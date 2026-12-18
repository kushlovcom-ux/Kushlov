import { env } from '../../config/env';
import { MockPaymentProvider } from './mock.provider';
import { RazorpayPaymentProvider } from './razorpay.provider';
import { PaymentProvider } from './provider.interface';

/**
 * Payment provider factory. Add new providers (Stripe, Razorpay, PayPal…) by
 * implementing PaymentProvider and registering them here — the rest of the app
 * only depends on the interface, never a concrete provider.
 */
let provider: PaymentProvider | null = null;

export function getPaymentProvider(): PaymentProvider {
  if (provider) return provider;
  const name = env.PAYMENT_PROVIDER.trim().toLowerCase();
  if (name === 'mock' && env.NODE_ENV === 'test' && !process.env.VERCEL) {
    provider = new MockPaymentProvider();
  } else if (name === 'razorpay') {
    provider = new RazorpayPaymentProvider();
  } else {
    throw new Error('Only Razorpay checkout is enabled');
  }
  return provider;
}

/** Reset cached provider (tests / hot reload). */
export function resetPaymentProvider() {
  provider = null;
}

export * from './provider.interface';
