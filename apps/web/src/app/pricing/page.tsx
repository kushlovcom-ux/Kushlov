import Link from 'next/link';
import { Gem } from 'lucide-react';
import { ServicePage } from '@/components/layout/service-page';
import { API_BASE } from '@/lib/env';

export const metadata = { title: 'Diamond prices' };
export const dynamic = 'force-dynamic';
type Pack = { id: string; diamonds: number; bonus: number; priceInr: number };
async function prices(): Promise<Pack[]> {
  try {
    const res = await fetch(API_BASE + '/payments/packages', {
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return data.data.packages
      .filter(
        (p: Pack) =>
          Number.isFinite(p.priceInr) &&
          p.priceInr > 0 &&
          Number.isInteger(p.diamonds) &&
          p.diamonds > 0 &&
          Number.isInteger(p.bonus) &&
          p.bonus >= 0,
      )
      .sort((a: Pack, b: Pack) => a.priceInr - b.priceInr);
  } catch {
    return [];
  }
}
const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
});
export default async function Pricing() {
  const packs = await prices();
  return (
    <ServicePage
      title="Diamond prices"
      subtitle="Compare packs for India. Use diamonds for virtual gifts, calls and live interactions."
      sections={[
        [
          'Before you pay',
          'Prices are in Indian rupees for accounts registered in India. Your account country determines the currency and price at checkout. Review the amount in your wallet before authorising payment.',
        ],
        [
          'Using your balance',
          'The total includes any bonus shown. Diamonds are digital credits for Kushlov services. You cannot redeem purchased diamonds for cash. Host earnings are handled separately.',
        ],
      ]}
      links={[
        ['Digital delivery', '/shipping-policy'],
        ['Refunds and cancellations', '/refund-policy'],
      ]}
    >
      {packs.length ? (
        <ul className="divide-y divide-white/10 rounded-2xl border border-white/15 bg-white/[.03]">
          {packs.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-4 py-5 sm:px-6">
              <Gem className="size-6 shrink-0 text-brand-pink" aria-hidden />
              <div className="flex-1">
                <strong className="text-base text-white sm:text-lg">
                  {(p.diamonds + p.bonus).toLocaleString('en-IN')} diamonds
                </strong>
                {p.bonus > 0 && (
                  <p className="text-sm">
                    {p.diamonds.toLocaleString('en-IN')} +{' '}
                    <span className="text-emerald-300">
                      {p.bonus.toLocaleString('en-IN')} bonus
                    </span>
                  </p>
                )}
              </div>
              <strong className="text-lg tabular-nums text-white">{inr.format(p.priceInr)}</strong>
            </li>
          ))}
        </ul>
      ) : (
        <p role="status">
          Prices are temporarily unavailable.{' '}
          <a className="underline" href="/pricing">
            Try again
          </a>{' '}
          or{' '}
          <Link className="underline" href="/contact">
            contact support
          </Link>
          .
        </p>
      )}
      <Link
        href="/wallet"
        className="inline-flex rounded-full bg-brand-pink px-6 py-3 font-semibold text-white"
      >
        Open wallet to buy diamonds
      </Link>
    </ServicePage>
  );
}
