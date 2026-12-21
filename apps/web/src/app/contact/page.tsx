import { business } from '@/lib/business';
import { ServicePage } from '@/components/layout/service-page';
import { SupportEmail } from '@/components/support-email';
export const metadata = { title: 'Contact us' };
export default function Contact() {
  return (
    <ServicePage
      title="Contact us"
      subtitle="Get help with your account, a payment or a safety concern. You can contact us without signing in."
      sections={[
        [
          'Payments and refunds',
          'Include your order or payment ID, the amount and the transaction date. For a missing wallet credit, tell us which pack you bought.',
        ],

        [
          'Safety reports',
          'Include the username, approximate time and what happened. If someone is in immediate danger, contact local emergency services.',
        ],
      ]}
      links={[
        ['My support tickets', '/support/tickets'],
        ['Request account deletion', '/account-deletion'],
        ['Refund policy', '/refund-policy'],
        ['Safety center', '/safety'],
      ]}
    >
      <p>{business.hours}</p>
      <section id="grievance" className="border-l-2 border-brand-pink pl-4">
        <h2 className="font-semibold text-white">Complaints and grievances</h2>
        <p>
          For complaints, email{' '}
          <a
            className="underline"
            href={'mailto:' + business.email + '?subject=Kushlov%20grievance'}
          >
            {business.email}
          </a>{' '}
          or call{' '}
          <a className="underline" href={'tel:' + business.phone.replaceAll(' ', '')}>
            {business.phone}
          </a>
          . Include the issue, any relevant dates and how we can reach you.
        </p>
      </section>
      <SupportEmail />
    </ServicePage>
  );
}
