import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { MarketingContentPage } from './marketing-content-page';
export function ServicePage({
  title,
  subtitle,
  sections,
  links,
  children,
}: {
  title: string;
  subtitle: string;
  sections: [string, string][];
  links: [string, string][];
  children?: React.ReactNode;
}) {
  return (
    <MarketingContentPage title={title} subtitle={subtitle}>
      {children}
      {sections.map(([heading, copy]) => (
        <section key={heading}>
          <h2 className="mb-2 text-xl font-semibold text-white">{heading}</h2>
          <p>{copy}</p>
        </section>
      ))}
      <nav
        aria-label="Related pages"
        className="grid gap-3 border-t border-white/10 pt-6 sm:grid-cols-2"
      >
        {links.map(([label, href]) => (
          <Link
            key={href}
            href={href}
            className="flex items-center justify-between gap-3 rounded-xl border border-white/15 px-4 py-3 font-medium text-white hover:border-brand-pink"
          >
            {label}
            <ArrowUpRight className="size-5 shrink-0 text-brand-pink" aria-hidden />
          </Link>
        ))}
      </nav>
    </MarketingContentPage>
  );
}
