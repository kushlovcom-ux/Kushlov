import Link from 'next/link';
import { Facebook, Instagram, Youtube } from 'lucide-react';
import { Logo } from '@kushlov/ui';
import { business } from '@/lib/business';

const groups = {
  Explore: [
    ['Discover people', '/discover'],
    ['Live streams', '/live'],
    ['My matches', '/matches'],
    ['Diamond prices', '/pricing'],
    ['Wallet & gifts', '/wallet'],
  ],
  Kushlov: [
    ['About us', '/about'],
    ['Community guidelines', '/community-guidelines'],
    ['Host agreement', '/host-agreement'],
    ['Careers', '/careers'],
    ['Contact us', '/contact'],
  ],
  Support: [
    ['Help center', '/help'],
    ['Safety center', '/safety'],
    ['Report a concern', '/contact#message'],
    ['Digital delivery', '/shipping-policy'],
    ['Delete account', '/account-deletion'],
  ],
} as const;

const social = [
  ['YouTube', 'https://youtube.com/@kushlov-x7o', Youtube],
  ['Instagram', 'https://www.instagram.com/khus655940/', Instagram],
  ['Facebook', 'https://www.facebook.com/share/19QLco38K6/', Facebook],
] as const;

export function SiteFooter() {
  return (
    <footer className="mt-12 bg-white text-slate-600">
      <div className="container max-w-6xl px-5 pt-12 sm:px-8">
        <div className="grid grid-cols-2 gap-x-5 gap-y-8 pb-10 sm:grid-cols-3 lg:grid-cols-[1.45fr_1fr_1fr_1fr] lg:gap-12">
          <div className="col-span-full lg:col-span-1">
            <Link href="/" className="inline-flex" aria-label="Kushlov home">
              <Logo size={28} />
            </Link>
            <p className="mt-3 max-w-[17rem] text-sm leading-5">
              Meet new people, join live streams and find your match on Kushlov. For ages 18+.
            </p>
            <div className="my-4 flex gap-2">
              {social.map(([label, href, Icon]) => (
                <a
                  key={label}
                  aria-label={label}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="grid size-9 place-items-center rounded-full border border-slate-200 transition-colors hover:bg-slate-100 hover:text-slate-950"
                >
                  <Icon size={16} />
                </a>
              ))}
            </div>
            <a
              href="https://play.google.com/store/apps/details?id=com.kushlov.app"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-lg bg-black px-3 py-1.5 text-white hover:bg-slate-800"
            >
              <svg aria-hidden="true" width="22" height="24" viewBox="0 0 22 24">
                <path fill="#4285f4" d="M1 1L12 12 1 23Z" />
                <path fill="#34a853" d="M1 1Q2 0 4 1L16 8 12 12Z" />
                <path fill="#fbbc04" d="M16 8L21 11Q22 12 21 13L16 16 12 12Z" />
                <path fill="#ea4335" d="M1 23L12 12 16 16 4 23Q2 24 1 23Z" />
              </svg>
              <span className="text-base font-medium leading-5">
                <span className="block text-[9px] uppercase leading-3">Get it on</span>Google Play
              </span>
            </a>
          </div>
          {Object.entries(groups).map(([title, links]) => (
            <nav key={title} aria-label={title}>
              <h2 className="mb-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-700">
                {title}
              </h2>
              <ul className="space-y-2.5 text-sm">
                {links.map(([label, href]) => (
                  <li key={href}>
                    <Link href={href} className="hover:text-pink-700">
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 py-5 text-xs">
          <div className="flex flex-wrap gap-x-3 gap-y-2">
            <span>© Kushlov {new Date().getFullYear()}</span>
            <a href={'mailto:' + business.email}>{business.email}</a>
            <a href={'tel:' + business.phone.replaceAll(' ', '')}>{business.phone}</a>
          </div>
          <nav aria-label="Policies" className="flex flex-wrap gap-4 hover:[&_a:hover]:underline">
            <Link href="/terms">Terms</Link>
            <Link href="/privacy">Privacy</Link>
            <Link href="/refund-policy">Refunds</Link>
            <Link href="/cookies">Cookies</Link>
          </nav>
        </div>
      </div>
    </footer>
  );
}
