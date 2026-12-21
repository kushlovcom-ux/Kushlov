import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { PaymentStatus } from '@kushlov/types';
import { env } from '../../config/env';
import { ApiError } from '../../utils/ApiError';
import {
  CreateChargeInput,
  CreateChargeResult,
  PaymentProvider,
  VerifyPayload,
  VerifyResult,
} from './provider.interface';

/** Convert major currency units to Razorpay smallest unit (paise / cents). */
function toMinorUnits(amount: number): number {
  return Math.round(Number(amount) * 100);
}

const PROJECT = 'kushlov';

function validSignature(body: Buffer | string, secret: string, signature: string): boolean {
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export class RazorpayPaymentProvider implements PaymentProvider {
  readonly name = 'razorpay';
  private client: Razorpay;

  constructor() {
    if (
      !env.RAZORPAY_KEY_ID?.startsWith('rzp_' + env.RAZORPAY_MODE + '_') ||
      !/^rzp_(test|live)_[A-Za-z0-9]+$/.test(env.RAZORPAY_KEY_ID) ||
      (env.RAZORPAY_MODE === 'live' &&
        process.env.VERCEL_ENV &&
        process.env.VERCEL_ENV !== 'production') ||
      !env.RAZORPAY_KEY_SECRET ||
      !env.RAZORPAY_WEBHOOK_SECRET?.trim() ||
      env.RAZORPAY_WEBHOOK_SECRET.trim() === env.RAZORPAY_KEY_SECRET
    ) {
      console.error('Razorpay configuration rejected', {
        mode: env.RAZORPAY_MODE,
        modeMatchesKey: Boolean(env.RAZORPAY_KEY_ID?.startsWith('rzp_' + env.RAZORPAY_MODE + '_')),
        validKeyFormat: /^rzp_(test|live)_[A-Za-z0-9]+$/.test(env.RAZORPAY_KEY_ID ?? ''),
        production: process.env.VERCEL_ENV === 'production',
        hasApiSecret: Boolean(env.RAZORPAY_KEY_SECRET),
        hasWebhookSecret: Boolean(env.RAZORPAY_WEBHOOK_SECRET?.trim()),
        reusedSecret: env.RAZORPAY_WEBHOOK_SECRET?.trim() === env.RAZORPAY_KEY_SECRET,
      });
      throw new Error('Check Razorpay mode, API credentials and separate webhook secret');
    }
    this.client = new Razorpay({
      key_id: env.RAZORPAY_KEY_ID,
      key_secret: env.RAZORPAY_KEY_SECRET,
    });
  }

  private credentialCheck?: { until: number; result: Promise<boolean> };

  // Coalesce concurrent readiness checks and never expose orders or SDK errors.
  checkCredentials(): Promise<boolean> {
    if (!this.credentialCheck || this.credentialCheck.until <= Date.now()) {
      const result = this.client.orders
        .all({ receipt: 'kushlov-check-' + crypto.randomBytes(10).toString('hex'), count: 1 })
        .then(response => Array.isArray(response.items))
        .catch(() => false);
      this.credentialCheck = { until: Date.now() + 60_000, result };
    }
    return this.credentialCheck.result;
  }

  async createCharge(input: CreateChargeInput): Promise<CreateChargeResult> {
    // Razorpay Checkout on Indian accounts is most reliable with INR.
    const currency = (input.currency || 'INR').toUpperCase();
    const amount = Number(input.amount);
    if (currency !== 'INR' && currency !== 'USD') {
      throw ApiError.badRequest('Unsupported currency');
    }
    // Razorpay minimum is 100 paise / 1.00 in major units.
    if (!Number.isFinite(amount) || amount < 1) {
      throw ApiError.badRequest(
        'Payment amount is too low for Razorpay (minimum 1.00). Check diamond package prices (priceInr / priceUsd).',
      );
    }

    const amountMinor = toMinorUnits(amount);
    if (!Number.isSafeInteger(amountMinor) || amountMinor / 100 !== amount) {
      throw ApiError.badRequest('Package price must have at most two decimal places');
    }

    try {
      const order = await this.client.orders.create({
        amount: amountMinor,
        currency,
        receipt: input.paymentId.slice(0, 40),
        notes: {
          ...(input.metadata ?? {}),
          project: PROJECT,
          paymentId: input.paymentId,
          userId: input.userId,
          description: input.description,
        },
      });

      return {
        providerRef: order.id,
        keyId: env.RAZORPAY_KEY_ID,
        amount,
        currency,
        status: PaymentStatus.Pending,
      };
    } catch (err: unknown) {
      const message =
        err && typeof err === 'object' && 'error' in err
          ? String((err as { error?: { description?: string } }).error?.description || err)
          : err instanceof Error
            ? err.message
            : 'Razorpay order creation failed';
      throw ApiError.badRequest(`Razorpay error: ${message}`);
    }
  }

  async verify(providerRef: string, payload?: VerifyPayload): Promise<VerifyResult> {
    const orderId = payload?.razorpayOrderId || providerRef;
    const paymentId = payload?.razorpayPaymentId;
    const signature = payload?.razorpaySignature;

    if (!paymentId || !signature) {
      return { status: PaymentStatus.Pending, providerRef: orderId };
    }

    if (orderId !== providerRef) {
      return { status: PaymentStatus.Failed, providerRef };
    }

    if (!validSignature(orderId + '|' + paymentId, env.RAZORPAY_KEY_SECRET!, signature)) {
      return { status: PaymentStatus.Failed, providerRef };
    }
    return this.checkCapture(providerRef, paymentId);
  }

  async checkCapture(providerRef: string, paymentId?: string): Promise<VerifyResult> {
    // Only query order payments after the controller confirms local ownership.
    if (!paymentId) {
      paymentId = (await this.client.orders.fetchPayments(providerRef)).items.find(
        (item) => item.status === 'captured',
      )?.id;
      if (!paymentId) throw ApiError.conflict('Awaiting capture');
    }
    const payment = await this.client.payments.fetch(paymentId);
    if (payment.id !== paymentId || payment.order_id !== providerRef || payment.amount_refunded) {
      throw ApiError.conflict('Payment does not match the order or has a refund');
    }
    return {
      status:
        payment.status === 'captured' && payment.captured
          ? PaymentStatus.Succeeded
          : PaymentStatus.Pending,
      providerRef,
      amount: Number(payment.amount) / 100,
      meta: { razorpayPaymentId: paymentId, currency: payment.currency },
    };
  }

  async refund(paymentId: string, amount: number): Promise<VerifyResult> {
    const refund = await this.client.payments.refund(paymentId, {
      amount: toMinorUnits(amount),
      notes: { project: PROJECT },
    });
    return {
      status:
        refund.status === 'processed'
          ? PaymentStatus.Refunded
          : refund.status === 'failed'
            ? PaymentStatus.Failed
            : PaymentStatus.Pending,
      providerRef: paymentId,
      amount: Number(refund.amount) / 100,
      meta: { razorpayRefundId: refund.id },
    };
  }

  async handleWebhook(rawBody: Buffer, signature?: string) {
    if (
      !Buffer.isBuffer(rawBody) ||
      !signature ||
      !validSignature(rawBody, env.RAZORPAY_WEBHOOK_SECRET!, signature)
    )
      return null;
    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return null;
    }
    if (typeof event?.event !== 'string') return null;
    const order = event.payload?.order?.entity;
    const payment = event.payload?.payment?.entity;
    const refund = event.payload?.refund?.entity;
    const ignored = { ignored: true } as const;
    const projects = [order, payment, refund]
      .map((entity) => entity?.notes?.project)
      .filter((project) => typeof project === 'string' && project.trim())
      .map((project) => project.trim().toLowerCase());
    if (projects.some((project) => project !== PROJECT)) return ignored;
    const tagged = projects.length > 0;
    const providerRef = payment?.order_id || order?.id;
    if (providerRef && typeof providerRef !== 'string') return null;
    if (order?.id && payment?.order_id && order.id !== payment.order_id) return null;
    if (event.event === 'refund.processed' || event.event === 'refund.failed') {
      if (
        typeof refund?.payment_id !== 'string' ||
        !refund.payment_id ||
        typeof refund.id !== 'string' ||
        !refund.id
      )
        return null;
      return {
        tagged,
        providerRef,
        paymentId: refund.payment_id,
        refundId: refund.id,
        refundAmount: Number(refund.amount) / 100,
        status: event.event === 'refund.processed' ? PaymentStatus.Refunded : PaymentStatus.Failed,
      };
    }
    if (!['payment.failed', 'payment.captured', 'order.paid'].includes(event.event)) return ignored;
    if (!providerRef) return tagged ? null : ignored;
    if (payment?.id != null && typeof payment.id !== 'string') return null;
    return {
      tagged,
      providerRef,
      paymentId: payment?.id,
      status: event.event === 'payment.failed' ? PaymentStatus.Failed : PaymentStatus.Succeeded,
    };
  }
}
