'use client';
import { toast } from 'sonner';
import { api, apiError } from '@/lib/api';
import { useLogin } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useState } from 'react';
export function SmsLogin({ link = false }: { link?: boolean }) {
  const [open, setOpen] = useState(false),
    [phone, setPhone] = useState(''),
    [code, setCode] = useState(''),
    [sent, setSent] = useState(false),
    [busy, setBusy] = useState(false);
  const login = useLogin();
  const label = link ? 'Link mobile number' : 'Continue with SMS';
  const hint = sent
    ? 'Enter the KLPro Company code sent to +91 ' + phone + '. It expires in 5 minutes.'
    : link
      ? 'Verify your number to sign in by SMS.'
      : 'New numbers create a new account. To keep an existing account, sign in first and link your number in your profile.';
  const action = sent ? (link ? 'Verify and link' : 'Verify and continue') : 'Send code';
  async function submit() {
    if (busy) return;
    setBusy(true);
    try {
      if (!sent) {
        await api.post(link ? '/auth/sms/link/request' : '/auth/sms/request', { phone });
        setSent(true);
      } else if (link) {
        await api.post('/auth/sms/link/verify', { phone, code });
        toast.success('Mobile number linked');
        setOpen(false);
        setSent(false);
        setCode('');
        setPhone('');
      } else await login.mutateAsync({ phone, code });
    } catch (e) {
      if (link || !sent) toast.error(apiError(e));
    } finally {
      setBusy(false);
    }
  }
  function reset() {
    setSent(false);
    setCode('');
  }

  return (
    <div className="my-4 space-y-3">
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={busy}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Cancel SMS verification' : label}
      </Button>
      {open && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="text-sm text-muted-foreground">{hint}</p>
          {sent ? (
            <Input
              key="otp"
              aria-label="Six-digit code"
              placeholder="Six-digit code"
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          ) : (
            <Input
              key="phone"
              aria-label="Mobile number (+91)"
              placeholder="Mobile number (+91)"
              required
              type="tel"
              autoComplete="tel-national"
              pattern="[6-9][0-9]{9}"
              maxLength={10}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          )}
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? 'Please wait…' : action}
          </Button>
          {sent && (
            <button type="button" className="text-sm underline" disabled={busy} onClick={reset}>
              Change number or resend after 60 seconds
            </button>
          )}
        </form>
      )}
    </div>
  );
}
