import { ServicePage } from '@/components/layout/service-page';
export const metadata = { title: 'Delete your Kushlov account' };
export default function Page() {
  return (
    <ServicePage
      title="Delete your Kushlov account"
      subtitle="Request permanent deletion of your account and associated data without signing in."
      sections={[
        [
          '1. Send your request',
          'Email kushlov.com@gmail.com with the subject “Delete my Kushlov account”. Include your username and registered email or mobile number with country code. If possible, write from the registered email. Do not send a password or verification code.',
        ],
        [
          '2. Verify ownership',
          'Support may ask for information to confirm the account belongs to you. If you no longer have access to the registered email or phone, mention this in your request.',
        ],
        [
          '3. Review what will be removed',
          'The request covers your login, profile, uploaded media and associated personal data. Deletion ends account access. Resolve outstanding purchases or host withdrawals first. Deleting the app alone does not close your account.',
        ],
        [
          'Records we may retain',
          'We may retain payment, dispute, security or safety records where needed for legal obligations, fraud prevention or resolving claims. Copies saved by other users are outside our control. Contact support for the retention details applicable to your request.',
        ],
      ]}
      links={[
        [
          'Email a deletion request',
          'mailto:kushlov.com@gmail.com?subject=Delete%20my%20Kushlov%20account',
        ],
        ['Privacy policy', '/privacy'],
      ]}
    ></ServicePage>
  );
}
