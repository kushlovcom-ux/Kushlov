'use client';
import { toast } from 'sonner';
import { api, apiError } from '@/lib/api';
import { useLogin } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useState } from 'react';
export function SmsLogin({ link = false }: { link?: boolean }) {
  const [open, setOpen] = useState(!link),
    [phone, setPhone] = useState(''),
    [code, setCode] = useState(''),
    [sent, setSent] = useState(false),
    [busy, setBusy] = useState(false);
  const login = useLogin();
  const input = phone.trim();
  const email = !link && input.includes('@');
  const destination = email ? { email: input } : { phone: input.replace(/\s/g, '') };
  const hint = sent
    ? (email
        ? 'If registered, ' + input + ' will receive a code.'
        : 'Enter the code sent to ' + input + '.') + ' Codes expire in 5 minutes.'
    : link
      ? 'Verify your number to sign in by SMS.'
      : 'Use your registered email or Indian mobile number. New numbers create a new account.';
  const action = sent ? (link ? 'Verify and link' : 'Verify and continue') : 'Send OTP';
  async function submit() {
    if (busy) return;
    setBusy(true);
    try {
      if (!sent) {
        await api.post(
          link ? '/auth/sms/link/request' : email ? '/auth/email-otp/request' : '/auth/sms/request',
          destination,
        );
        setSent(true);
      } else if (link) {
        await api.post('/auth/sms/link/verify', { ...destination, code });
        toast.success('Mobile number linked');
        setOpen(false);
        setSent(false);
        setCode('');
        setPhone('');
      } else await login.mutateAsync({ ...destination, code });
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
      {link && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={busy}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Cancel SMS verification' : 'Link mobile number'}
        </Button>
      )}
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
              aria-label={link ? 'Mobile number (+91)' : 'Email or mobile number'}
              placeholder={link ? 'Mobile number (+91)' : 'Email or mobile number'}
              required
              type={link ? 'tel' : 'text'}
              autoComplete={link ? 'tel-national' : 'username'}
              autoCapitalize="none"
              maxLength={link ? 10 : 254}
              disabled={busy}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          )}
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? 'Please wait…' : action}
          </Button>
          {sent && (
            <button type="button" className="text-sm underline" disabled={busy} onClick={reset}>
              Go back or resend after 60 seconds
            </button>
          )}
        </form>
      )}
    </div>
  );
}
