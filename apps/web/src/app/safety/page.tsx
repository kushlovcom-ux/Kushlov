import { ServicePage } from '@/components/layout/service-page';
export const metadata = { title: 'Safety center' };
export default function Page() {
  return (
    <ServicePage
      title="Safety center"
      subtitle="Keep control of your conversations, gifts and personal information."
      sections={[
        [
          'Meet safely',
          'Kushlov is for adults only. Report suspected underage accounts, harassment or impersonation. If you meet in person, choose a public place and tell someone you trust.',
        ],
        [
          'Protect your money',
          'Do not send money to someone who promises a meeting, guaranteed earnings or special access. Never share a UPI PIN, login code or password. Use the wallet for purchases.',
        ],
        [
          'Report abuse',
          'Stop the interaction and use the report or block controls where available. Send the username, date and description to kushlov.com@gmail.com. Do not forward intimate material. For immediate danger, contact local emergency services.',
        ],
      ]}
      links={[
        ['Report an issue', '/contact#message'],
        ['Community guidelines', '/community-guidelines'],
      ]}
    ></ServicePage>
  );
}
