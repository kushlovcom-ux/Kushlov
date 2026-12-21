import { ServicePage } from '@/components/layout/service-page';
export const metadata = { title: 'Help center' };
export default function Page() {
  return (
    <ServicePage
      title="Help center"
      subtitle="Find the right next step for common account and wallet questions."
      sections={[
        [
          'How do I sign in?',
          'Enter your registered email or linked Indian mobile number and request a code. Use the newest code within five minutes. If you set a password, choose Log in with password instead.',
        ],
        [
          'Why is my account empty?',
          'A new mobile number can create a separate account. Sign in through your original method and link the number from your profile before using SMS login.',
        ],
        [
          'Where are my diamonds?',
          'Check Wallet on the account used at checkout. If the payment succeeded but your balance did not change, send support the payment reference before you retry.',
        ],
      ]}
      links={[
        ['Contact support', '/contact'],
        ['Payment support', '/refund-policy'],
        ['Safety center', '/safety'],
        ['Delete my account', '/account-deletion'],
      ]}
    ></ServicePage>
  );
}
