import { timingSafeEqual } from 'node:crypto';
import { business } from '@/lib/business';
import { company } from './company';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  const password = process.env.KUSHLOV_VERIFICATION_PASSWORD;
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  });
  if (!password) return new Response(null, { status: 404, headers });

  const expected = Buffer.from('Basic ' + Buffer.from('reviewer:' + password).toString('base64'));
  const actual = Buffer.from(request.headers.get('authorization') ?? '');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    headers.set('WWW-Authenticate', 'Basic realm="Kushlov verification"');
    return new Response(null, { status: 401, headers });
  }

  headers.set('Content-Type', 'text/html; charset=utf-8');
  return new Response(
    `<!doctype html>
<html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kushlov company verification</title>
<style>body{margin:8vh auto;padding:0 24px;max-width:38rem;font:16px/1.6 system-ui;color:#292335}dt{color:#83375e;font-weight:600;margin-top:1.25rem}dd{margin:0}</style>
<main><h1>Kushlov</h1><p>Dating and live streaming for adults aged 18 and over.</p>
<dl><dt>Registered operator</dt><dd>${company.name}</dd><dd>${company.address}</dd>
<dt>Registration</dt><dd>CIN ${company.cin}</dd><dd>GSTIN ${company.gstin}</dd>
<dt>Grievance Officer</dt><dd>${company.grievanceOfficer}</dd>
<dt>Support</dt><dd>${business.email} · ${business.phone}</dd><dd>${business.hours}</dd></dl></main></html>`,
    { headers },
  );
}
