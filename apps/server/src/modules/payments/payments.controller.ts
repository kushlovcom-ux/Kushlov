import { Request, Response } from 'express';
import {
  DiamondTxnReason,
  LedgerDirection,
  NotificationType,
  PaymentStatus,
  Role,
} from '@kushlov/types';
import { buildPaginated, parsePagination, getPackagePriceForCountry } from '@kushlov/utils';
import { Payment, User, DiamondTransaction, Wallet, type IPayment } from '../../models';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { ok, created } from '../../utils/response';
import { getSettings } from '../../services/settings.service';
import { creditDiamonds } from '../../services/wallet.service';
import { getPaymentProvider, type VerifyResult } from '../../services/payment';
import { notify } from '../../services/notification.service';
import { logger } from '../../config/logger';
import { env } from '../../config/env';

// Pre-mode orders have a stored public key or were created in test mode.
function modeFilter() {
  return { 'meta.keyId': env.RAZORPAY_MODE === 'live' ? /^rzp_live_/ : { $not: /^rzp_live_/ } };
}

/** GET /payments/packages — purchasable diamond packages (public). */
export const listPackages = asyncHandler(async (req: Request, res: Response) => {
  const settings = await getSettings();
  let country: string | undefined;
  if (req.user?.id) {
    const buyer = await User.findById(req.user.id).select('country');
    country = buyer?.country;
  }
  const packages = settings.diamondPackages
    .filter((p) => p.isActive)
    .map((p) => {
      const pkg = JSON.parse(JSON.stringify(p));
      const { amount, currency } = getPackagePriceForCountry(pkg, country);
      return { ...pkg, price: amount, currency };
    });
  const provider = getPaymentProvider();
  const providerName = provider.name;
  const razorpayKeyId = providerName === 'razorpay' ? env.RAZORPAY_KEY_ID : null;
  return ok(res, {
    packages,
    provider: providerName,
    razorpayKeyId,
    ...(req.query.check === 'gateway' && provider.checkCredentials
      ? { gatewayReady: await provider.checkCredentials() }
      : {}),
  });
});

/** POST /payments/purchase — start a diamond purchase for a package. */
export const purchaseDiamonds = asyncHandler(async (req: Request, res: Response) => {
  if (req.user?.role === Role.Host) {
    throw ApiError.forbidden('Hosts cannot purchase diamonds');
  }
  const { packageId } = req.body;
  const settings = await getSettings();
  const pkg = settings.diamondPackages.find((p) => p.id === packageId && p.isActive);
  if (!pkg) throw ApiError.badRequest('Invalid package');

  const buyer = await User.findById(req.user!.id).select('country email displayName');
  const { amount, currency } = getPackagePriceForCountry(pkg as any, buyer?.country);
  const diamonds = pkg.diamonds + pkg.bonus;
  const provider = getPaymentProvider();

  const payment = await Payment.create({
    user: req.user!.id,
    provider: provider.name,
    packageId: pkg.id,
    amount,
    currency,
    diamonds,
    status: PaymentStatus.Created,
  });

  const charge = await provider
    .createCharge({
      paymentId: payment._id.toString(),
      userId: req.user!.id,
      amount,
      currency,
      description: `${pkg.label} — ${diamonds} diamonds`,
      metadata: { paymentId: payment._id.toString() },
    })
    .catch(async (error) => {
      await Payment.updateOne(
        { _id: payment._id },
        { status: PaymentStatus.Failed, failureReason: 'Order creation failed' },
      );
      throw error;
    });

  payment.currency = charge.currency ?? currency;
  payment.providerRef = charge.providerRef;
  payment.status = charge.status;
  payment.meta = {
    ...(payment.meta ?? {}),
    keyId: charge.keyId,
  };
  await payment.save();

  return created(
    res,
    {
      paymentId: payment._id,
      provider: provider.name,
      providerRef: charge.providerRef,
      orderId: charge.providerRef,
      checkoutUrl: charge.checkoutUrl,
      clientSecret: charge.clientSecret,
      keyId: charge.keyId ?? env.RAZORPAY_KEY_ID,
      amount: charge.amount ?? amount,
      currency: charge.currency ?? currency,
      diamonds,
      prefill: {
        name: buyer?.displayName,
        email: buyer?.email,
      },
      status: payment.status,
    },
    'Payment created',
  );
});

/** POST /payments/:paymentId/verify — verify & settle a payment, crediting diamonds. */
export const verifyPayment = asyncHandler(async (req: Request, res: Response) => {
  const payment = await Payment.findOne({
    ...modeFilter(),
    _id: req.params.paymentId,
    user: req.user!.id,
  });
  if (!payment) throw ApiError.notFound('Payment not found');
  if (payment.status === PaymentStatus.Succeeded) {
    return ok(res, payment, 'Payment already settled');
  }

  const provider = getPaymentProvider();
  if (
    payment.provider !== provider.name ||
    !payment.providerRef ||
    payment.status === PaymentStatus.Refunded
  ) {
    throw ApiError.conflict('Order is unavailable');
  }
  const result = await provider.verify(payment.providerRef!, {
    razorpayPaymentId: req.body?.razorpay_payment_id,
    razorpayOrderId: req.body?.razorpay_order_id,
    razorpaySignature: req.body?.razorpay_signature,
  });

  if (result.status === PaymentStatus.Pending) {
    throw ApiError.conflict('Awaiting capture. Check wallet history before paying again.');
  }
  await settlePayment(payment, result);
  return ok(res, await Payment.findById(payment._id), 'Payment successful');
});

async function settlePayment(payment: IPayment, result: VerifyResult) {
  if (
    result.status !== PaymentStatus.Succeeded ||
    result.providerRef !== payment.providerRef ||
    (payment.provider === 'razorpay' &&
      (result.amount !== payment.amount ||
        result.meta?.currency !== payment.currency ||
        !result.meta?.razorpayPaymentId))
  ) {
    throw ApiError.badRequest('Payment verification failed');
  }
  const credited = await Payment.db.transaction(async (session) => {
    const updated = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        status: { $in: [PaymentStatus.Pending, PaymentStatus.Created, PaymentStatus.Failed] },
      },
      {
        $set: { status: PaymentStatus.Succeeded, meta: { ...payment.meta, ...result.meta } },
        $unset: { failureReason: 1 },
      },
      { session, new: true },
    );
    if (!updated) {
      if (
        await Payment.exists({ _id: payment._id, status: PaymentStatus.Succeeded }).session(session)
      )
        return false;
      throw ApiError.conflict('Payment already reversed');
    }
    await creditDiamonds({
      userId: payment.user,
      amount: payment.diamonds,
      reason: DiamondTxnReason.Purchase,
      reference: payment._id,
      referenceModel: 'Payment',
      session,
    });
    return true;
  });
  if (credited)
    await notify({
      userId: payment.user,
      type: NotificationType.Payment,
      title: 'Diamonds added',
      body: payment.diamonds + ' diamonds have been added to your wallet',
    }).catch((err) => logger.warn({ err }, 'Payment notification failed'));
}

/** GET /payments — payment history for the current user. */
export const listMyPayments = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = { user: req.user!.id };
  const [items, total] = await Promise.all([
    Payment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Payment.countDocuments(filter),
  ]);
  return ok(res, buildPaginated(items, page, limit, total));
});

/** POST /payments/webhook — provider callbacks (raw body). */
export const webhook = asyncHandler(async (req: Request, res: Response) => {
  const provider = getPaymentProvider();
  const event = await provider.handleWebhook(req.body, req.get('x-razorpay-signature'));
  if (!event) return res.status(400).json({ received: false });
  if ('ignored' in event) return res.json({ received: true });
  // Legacy orders and payment-only deliveries may omit order notes. A signed
  // event still needs an exact local order or refund payment ID match.
  if (!event.providerRef && !(event.refundId && event.paymentId)) {
    return res.status(400).json({ received: false });
  }
  const payment = await Payment.findOne({
    provider: provider.name,
    ...modeFilter(),
    ...(event.providerRef
      ? { providerRef: event.providerRef }
      : { 'meta.razorpayPaymentId': event.paymentId }),
  });
  if (!payment) {
    // Retry explicitly owned events if the order mapping isn't visible yet.
    if (event.tagged) return res.status(503).json({ received: false });
    return res.json({ received: true });
  }
  if (event.refundId) {
    if (
      event.paymentId !== payment.meta?.razorpayPaymentId ||
      event.refundAmount !== payment.amount
    ) {
      throw ApiError.conflict('Unmatched or partial refund requires review');
    }
    await finishRefund(payment, event.refundId, event.status);
  } else if (event.status === PaymentStatus.Succeeded) {
    if (![PaymentStatus.Succeeded, PaymentStatus.Refunded].includes(payment.status)) {
      if (!provider.checkCapture || !event.providerRef)
        throw ApiError.badRequest('Missing capture');
      await settlePayment(payment, await provider.checkCapture(event.providerRef, event.paymentId));
    }
  } else if (event.status === PaymentStatus.Failed) {
    await Payment.updateOne(
      { _id: payment._id, status: PaymentStatus.Pending },
      { $set: { status: PaymentStatus.Failed, failureReason: 'Payment attempt failed' } },
    );
  }
  return res.json({ received: true });
});

// Reserve the diamonds before calling Razorpay. Never retry a refund on an ambiguous network error.
async function reserveRefund(id: string) {
  return Payment.db.transaction(async (session) => {
    const payment = await Payment.findOneAndUpdate(
      {
        _id: id,
        provider: 'razorpay',
        ...modeFilter(),
        status: PaymentStatus.Succeeded,
        'meta.razorpayPaymentId': { $type: 'string' },
        'meta.refundPending': { $ne: true },
      },
      { $set: { 'meta.refundPending': true }, $unset: { 'meta.refundId': 1 } },
      { session, new: true },
    );
    if (!payment) throw ApiError.conflict('Not eligible for a full refund');
    const wallet = await Wallet.findOneAndUpdate(
      { user: payment.user, diamonds: { $gte: payment.diamonds } },
      { $inc: { diamonds: -payment.diamonds } },
      { session, new: true },
    );
    if (!wallet) throw ApiError.conflict('Insufficient diamonds for refund');
    await DiamondTransaction.create(
      [
        {
          user: payment.user,
          direction: LedgerDirection.Debit,
          amount: payment.diamonds,
          balanceAfter: wallet.diamonds,
          reason: DiamondTxnReason.Refund,
          reference: payment._id,
          referenceModel: 'Payment',
        },
      ],
      { session },
    );
    return payment;
  });
}

async function finishRefund(payment: IPayment, refundId: string, status: PaymentStatus) {
  if (payment.status === PaymentStatus.Refunded) return;
  if (!payment.meta?.refundPending && status === PaymentStatus.Refunded) {
    await reserveRefund(String(payment._id));
  }
  await Payment.db.transaction(async (session) => {
    const failed = status === PaymentStatus.Failed;
    const updated = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        status: PaymentStatus.Succeeded,
        'meta.refundPending': true,
        $or: [{ 'meta.refundId': refundId }, { 'meta.refundId': { $exists: false } }],
        'meta.failedRefunds': { $ne: refundId },
      },
      {
        $set: {
          'meta.refundId': refundId,
          'meta.refundPending': status === PaymentStatus.Pending,
          ...(status === PaymentStatus.Refunded ? { status, refundedAmount: payment.amount } : {}),
        },
        ...(failed ? { $addToSet: { 'meta.failedRefunds': refundId } } : {}),
      },
      { session },
    );
    if (updated && failed)
      await creditDiamonds({
        userId: payment.user,
        amount: payment.diamonds,
        reason: DiamondTxnReason.Refund,
        reference: payment._id,
        referenceModel: 'Payment',
        session,
      });
  });
}

export const refundPayment = asyncHandler(async (req: Request, res: Response) => {
  const provider = getPaymentProvider();
  if (provider.name !== 'razorpay') throw ApiError.conflict('Refunds unavailable');
  const payment = await reserveRefund(String(req.params.paymentId));
  const id = String(payment.meta?.razorpayPaymentId);
  let result;
  try {
    result = await provider.refund(id, payment.amount);
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode === 400) {
      await finishRefund(payment, 'rejected-' + Date.now(), PaymentStatus.Failed);
    }
    throw ApiError.conflict('Check the refund in Razorpay before retrying');
  }
  await finishRefund(payment, String(result.meta?.razorpayRefundId), result.status);
  return ok(res, await Payment.findById(payment._id));
});
