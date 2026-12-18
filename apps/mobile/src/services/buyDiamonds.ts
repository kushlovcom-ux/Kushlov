import { paymentsApi } from '@/api/payments';
import { openCheckout } from './razorpay';

export async function buyDiamonds(
  packageId: string,
  prefill: { email?: string; name?: string },
  expectedKey?: string | null,
) {
  const order = await paymentsApi.purchase(packageId);
  if (!expectedKey || order.keyId !== expectedKey)
    throw new Error('Checkout changed. Refresh the wallet and try again.');
  if (order.provider !== 'razorpay' || !order.paymentId || !order.keyId || !order.orderId) {
    throw new Error('Razorpay checkout is unavailable');
  }
  const response = await openCheckout({
    key: order.keyId,
    amount: order.amount,
    currency: order.currency,
    order_id: order.orderId,
    description: 'Diamond top-up',
    prefill,
  });
  for (let attempt = 0; ; attempt++) {
    try {
      return await paymentsApi.verify(order.paymentId, response);
    } catch (error) {
      if (attempt >= 3 || (error as { response?: { status: number } }).response?.status !== 409)
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
}
