import { ServicePage } from '@/components/layout/service-page';
export const metadata = { title: 'Refunds and cancellations' };
export default function Page() {
  return (
    <ServicePage
      title="Refunds and cancellations"
      subtitle="What to do if a payment fails, a charge appears twice or diamonds are missing."
      sections={[
        [
          'Before payment',
          'Close checkout before authorising a payment to cancel the purchase. If you have already authorised it, check your wallet and payment history before trying again. Closing a window does not reverse a completed payment.',
        ],
        [
          'Debited but no diamonds',
          'If the payment failed or remains pending, check its status with your bank or payment provider. If it succeeded, refresh your wallet. Contact us if the credit is missing or two payments went through for one purchase.',
        ],
        [
          'Refund eligibility',
          'Purchases are generally final. We review duplicate charges, non-delivery, incorrect credits and unauthorised payments. Leave the disputed diamonds and any bonus unused while we investigate. A full refund removes the entire pack including its bonus. Your statutory rights remain unaffected.',
        ],
        [
          'Request a review',
          'Email kushlov.com@gmail.com with your account identifier, order ID, date, amount and reason. Report the issue promptly. Never send an OTP, PIN, password or full card number.',
        ],
        [
          'Where the money goes',
          'Approved refunds go back to the original payment method. We will share the status and available refund reference. Your bank or payment provider determines when the credit appears.',
        ],
      ]}
      links={[
        ['Payment support', '/contact#message'],
        ['Digital delivery', '/shipping-policy'],
        ['Diamond prices', '/pricing'],
        ['Terms of service', '/terms'],
      ]}
    ></ServicePage>
  );
}
