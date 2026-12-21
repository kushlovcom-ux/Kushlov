import { ServicePage } from '@/components/layout/service-page';
export const metadata = { title: 'About Kushlov' };
export default function Page() {
  return (
    <ServicePage
      title="About Kushlov"
      subtitle="A dating and live-streaming service for adults aged 18 and over."
      sections={[
        [
          'Meet someone',
          'Create a profile, discover people with shared interests and start a conversation. You can chat, make audio and video calls, or join a live stream.',
        ],
        [
          'How Kushlov earns money',
          'Members can buy diamonds to send virtual gifts and pay for eligible calls and live interactions. Approved hosts may earn gold and request withdrawals under the host agreement. Buying diamonds does not guarantee a match or a response.',
        ],
        [
          'Our operator',
          'KLPro (OPC) Private Limited operates Kushlov. Use the contact page to reach our support team.',
        ],
      ]}
      links={[
        ['View diamond prices', '/pricing'],
        ['Community guidelines', '/community-guidelines'],
        ['Host agreement', '/host-agreement'],
        ['Contact us', '/contact'],
      ]}
    />
  );
}
