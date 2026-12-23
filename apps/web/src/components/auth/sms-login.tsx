'use client';
import { toast } from 'sonner';
import { api, apiError } from '@/lib/api';
import { useLogin } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEffect, useState } from 'react';
import { useEnrollment, type Result, type Draft } from '@/store/enrollment';
import { useAuthResult } from '@/hooks/use-auth';
export function SmsLogin({
  mode = 'login',
  onCancel,
}: {
  mode?: 'add' | 'link' | 'login';
  onCancel?: () => void;
}) {
  const draft = useEnrollment((s) => s.draft),
    save = useEnrollment((s) => s.save);
  const [value, setValue] = useState(''),
    [code, setCode] = useState(''),
    [busy, setBusy] = useState(false),
    [sent, setSent] = useState(0),
    [remaining, count] = useState(0);
  const isEmail = value.includes('@');
  const dest = isEmail ? { email: value.trim() } : { phone: value.replace(/\s/g, '') };
  const label =
    mode === 'add'
      ? draft?.phone
        ? 'Email address'
        : 'Mobile number (+91)'
      : mode === 'link'
        ? 'Existing account email or mobile'
        : 'Email or mobile number';
  const hint = sent
    ? 'Enter the code sent to ' +
      (isEmail ? value[0] + '•••@' + value.split('@')[1] : '+91 •••••• ' + value.slice(-4)) +
      '. It expires in 5 minutes.'
    : mode === 'link'
      ? 'Verify your existing account to link this sign-in method.'
      : mode === 'add'
        ? 'Verify this contact to use it for sign-in.'
        : 'Enter an email or Indian mobile number. New here? Finish registration after verification.';
  const action = sent ? (mode === 'link' ? 'Verify and link' : 'Verify and continue') : 'Send OTP';
  useEffect(() => {
    if (!sent) return;
    const until = sent + 60000;
    count(60);
    const timer = setInterval(
      () => count(Math.max(0, Math.ceil((until - Date.now()) / 1000))),
      1000,
    );
    return () => clearInterval(timer);
  }, [sent]);
  const login = useLogin().mutateAsync,
    receive = useAuthResult();
  const post = async (path: string, body: unknown) => (await api.post(path, body)).data.data;

  async function submit(resend = false) {
    const verify = sent && !resend;
    if (busy) return;
    setBusy(true);
    try {
      if (mode === 'login') {
        if (verify) {
          await login({ ...dest, code });
          return;
        }
        await post(isEmail ? '/auth/email-otp/request' : '/auth/sms/request', dest);
      } else if (draft) {
        const result = await post('/auth/enroll/contact', {
          ticket: draft.ticket,
          mode,
          step: verify ? 'verify' : 'request',
          ...dest,
          code,
        });
        if (verify) {
          if (mode === 'link') receive(result as Result);
          else save({ ...draft, ...(result as Pick<Draft, 'email' | 'phone'>) });
          onCancel?.();
          return;
        }
      }
      setCode('');
      setSent(Date.now());
    } catch (e) {
      if (!verify || mode !== 'login') toast.error(apiError(e));
    } finally {
      setBusy(false);
    }
  }
  function reset() {
    setSent(0);
    setCode('');
  }
  return (
    <form
      className="my-4 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="text-sm text-muted-foreground">{hint}</p>
      {sent ? (
        <Input
          key="code"
          autoFocus
          aria-label="Six-digit code"
          placeholder="Six-digit code"
          autoComplete="one-time-code"
          inputMode="numeric"
          required
          pattern="[0-9]{6}"
          value={code}
          maxLength={6}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        />
      ) : (
        <Input
          key="value"
          autoCapitalize="none"
          aria-label={label}
          placeholder={label}
          required
          autoComplete="username"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      )}
      <Button className="w-full" type="submit" loading={busy}>
        {action}
      </Button>
      {!!sent && (
        <button type="button" className="text-sm underline" onClick={reset}>
          {remaining ? 'Change contact • Resend in ' + remaining + 's' : 'Change contact'}
        </button>
      )}
      {!!sent && !remaining && (
        <Button variant="outline" type="button" disabled={busy} onClick={() => void submit(true)}>
          Resend OTP
        </Button>
      )}
      {onCancel && (
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </form>
  );
}
