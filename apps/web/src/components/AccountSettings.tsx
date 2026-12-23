import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { signInWithGooglePopup as google } from '@/lib/firebase-auth';
import { api, apiError } from '@/lib/api';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/auth';
import { useQueryClient } from '@tanstack/react-query';

type Info = {
  phone: string;
  email: string;
  emailVerified: boolean;
  google: boolean;
  password: boolean;
  dob?: string;
  age?: number;
  photo: boolean;
  state?: string;
  city?: string;
};
export function useAccount(id?: string) {
  return useQuery({
    queryKey: ['account', id],
    enabled: !!id,
    queryFn: async () => (await api.get('/auth/account')).data.data as Info,
  });
}
export function AccountSettings({ info: i, bio }: { info: Info; bio?: string }) {
  const [action, setAction] = useState(''),
    [via, setVia] = useState(i.email ? 'email' : 'phone'),
    [value, setValue] = useState(''),
    [code, setCode] = useState(''),
    [currentCode, setCurrentCode] = useState(''),
    [busy, setBusy] = useState(false),
    [sent, setSent] = useState(false),
    [second, setSecond] = useState(false),
    [hide, setHidden] = useState(false);
  const qc = useQueryClient();
  const rows = [
    [
      'phone',
      i.phone ? i.phone + ' ✓ Verified' : 'No linked number',
      i.phone ? 'Change mobile number' : 'Link mobile number',
    ],
    [
      'email',
      i.email ? i.email + (i.emailVerified ? ' ✓ Verified' : ' • Unverified') : 'No linked email',
      i.email ? (i.emailVerified ? 'Change email' : 'Verify or change email') : 'Add email',
    ],
    [
      i.google ? 'disconnect' : 'connect',
      i.google ? 'Google connected' : 'Google not linked',
      i.google ? 'Disconnect Google' : 'Connect Google',
    ],
    ...(i.email
      ? [
          [
            'password',
            i.password ? 'Password configured' : 'No password',
            i.password ? 'Change password' : 'Set password',
          ],
        ]
      : []),
  ] as [string, string, string][];
  const missing = [
    !i.photo && 'photo',
    !bio && 'bio',
    !i.phone && 'mobile number',
    !i.emailVerified && 'verified email',
  ].filter(Boolean);
  const progress =
    'Profile ' + Math.round((8 - missing.length) * 12.5) + '% complete · Add ' + missing.join(', ');
  function reset(a = '') {
    setAction(a);
    setSent(false);
    setCode('');
    setCurrentCode('');
    setValue('');
    setSecond(false);
  }
  const contact = action === 'email' || action === 'phone';
  const target = via === 'phone' ? i.phone : i.email;
  const title = rows.find((r) => r[0] === action)?.[2];
  async function submit() {
    if (busy) return;
    setBusy(true);
    try {
      const body = {
        action,
        via,
        step: sent ? 'verify' : 'request',
        ...(contact ? { [action]: value.trim() } : {}),
        ...(sent
          ? {
              code,
              currentCode,
              ...(action === 'password' ? { password: value } : {}),
              ...(action === 'connect' ? { idToken: await google(false) } : {}),
            }
          : {}),
      };
      const path = '/auth/account/change';
      const result = (await api.post(path, body)).data.data;
      if (sent) {
        useAuthStore.getState().setAuth(result.user, result.accessToken, result.refreshToken);
        reset();
        void qc.invalidateQueries();
        toast.success('Account updated');
        return;
      }
      setSent(true);
      setSecond(result.needsNewCode);
    } catch (e) {
      toast.error(apiError(e));
    } finally {
      setBusy(false);
    }
  }
  const label = action === 'phone' ? 'New Indian mobile number' : 'Email address';
  const next = sent ? 'Confirm ' + title?.toLowerCase() : 'Send verification code';
  const note = 'Confirm with a code sent to ' + target + '. Other devices will be signed out.';
  return (
    <section className="space-y-4 rounded-2xl border border-white/10 p-5">
      {!hide && missing.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {progress}{' '}
          <button onClick={() => setHidden(true)} className="underline">
            Dismiss
          </button>
        </p>
      )}
      <h2 className="font-semibold">Account &amp; verification</h2>
      {!action ? (
        rows.map(([a, v, t]) => (
          <div key={a} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{v}</span>
            <Button variant="outline" onClick={() => reset(a)}>
              {t}
            </Button>
          </div>
        ))
      ) : (
        <form
          className="space-y-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <h3>{title}</h3>
          <p>{note}</p>
          {!sent && i.phone && i.email && (
            <button
              className="underline"
              type="button"
              onClick={() => setVia(via === 'phone' ? 'email' : 'phone')}
            >
              Verify via {via === 'phone' ? 'email' : 'mobile'}
            </button>
          )}
          {contact && !sent && (
            <Input
              placeholder={label}
              aria-label={label}
              required
              type={action === 'phone' ? 'tel' : 'email'}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
          {action === 'password' && (
            <PasswordInput
              autoComplete="new-password"
              placeholder="New password · 10–72 characters"
              minLength={10}
              maxLength={72}
              required
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
          {sent && (
            <label className="block">
              Current account code · {target}
              <Input
                required
                inputMode="numeric"
                pattern="[0-9]{6}"
                value={currentCode}
                onChange={(e) => setCurrentCode(e.target.value)}
              />
            </label>
          )}
          {second && (
            <label className="block">
              New contact code · {value}
              <Input
                required
                inputMode="numeric"
                pattern="[0-9]{6}"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
          )}
          <Button type="submit" loading={busy}>
            {next}
          </Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => reset()}>
            Cancel
          </Button>
        </form>
      )}
    </section>
  );
}
