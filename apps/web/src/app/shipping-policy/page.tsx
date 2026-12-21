import { ServicePage } from '@/components/layout/service-page';
export const metadata = { title: 'Shipping and digital delivery' };
export default function Page() {
  return (
    <ServicePage
      title="Shipping and digital delivery"
      subtitle="Diamond packs are delivered electronically to your Kushlov wallet."
      sections={[
        [
          'No physical shipping',
          'There is no parcel, shipping address or delivery fee. Sign in to the account you want credited before paying.',
        ],
        [
          'When diamonds arrive',
          'After the payment provider confirms capture, Kushlov credits the pack and its bonus to the purchasing account. This normally happens automatically. A pending payment can delay delivery.',
        ],
        [
          'Check your purchase',
          'Open Wallet on the same account and check the balance and transaction history. If you closed checkout, refresh the wallet before placing another order.',
        ],
        [
          'Delayed or missing credit',
          'If the provider shows a successful payment but your diamonds are missing, email kushlov.com@gmail.com with the payment ID, amount, account identifier and time of purchase.',
        ],
      ]}
      links={[
        ['Open wallet', '/wallet'],
        ['Payment support', '/contact#message'],
        ['Refunds and cancellations', '/refund-policy'],
        ['View prices', '/pricing'],
      ]}
    ></ServicePage>
  );
}
