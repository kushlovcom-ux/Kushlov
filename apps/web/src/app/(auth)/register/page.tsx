'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Camera } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Gender } from '@kushlov/types';
import { formatGender } from '@/lib/utils';
import { api, apiError } from '@/lib/api';
import { useAuthResult } from '@/hooks/use-auth';
import { useAuthStore } from '@/store/auth';
import { useEnrollment, type Draft } from '@/store/enrollment';
import { SmsLogin } from '@/components/auth/sms-login';
import { GoogleSignInButton } from '@/components/auth/google-sign-in-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { CountrySelect } from '@/components/ui/country-select';

export default function Register() {
  const draft = useEnrollment((s) => s.draft);
  const token = useAuthStore((s) => s.accessToken);
  const router = useRouter();
  const [ready, set] = useState(false);
  useEffect(() => {
    Promise.resolve(useEnrollment.persist.rehydrate()).finally(() => set(true));
  }, []);
  useEffect(() => {
    if (token) router.replace('/discover');
  }, [token, router]);
  if (!ready || token) return null;
  if (draft) return <Details key={draft.ticket} draft={draft} />;
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Create your account</h1>
      <SmsLogin />
      <GoogleSignInButton />
      <Link className="block text-center text-sm text-brand-pink" href="/login">
        Already registered? Log in
      </Link>
    </div>
  );
}
function Details({ draft: d }: { draft: Draft }) {
  const complete = d.status === 'PROFILE_COMPLETION_REQUIRED';
  const [mode, setMode] = useState<'add' | 'link'>();
  const [busy, setBusy] = useState(false),
    [country, setCountry] = useState(d.country || 'India');
  const [photo, setPhoto] = useState<File>(),
    [preview, setPreview] = useState(d.picture);
  const [showPassword, toggle] = useState(false);
  const receive = useAuthResult(),
    save = useEnrollment((s) => s.save);
  useEffect(() => {
    const t = setTimeout(
      () => {
        save(null);
        toast.error('Verification expired. Please start again.');
      },
      Math.max(0, Date.parse(d.expires) - Date.now()),
    );
    return () => clearTimeout(t);
  }, [d.expires, save]);
  useEffect(
    () => () => {
      if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">
        {complete ? 'Complete your profile' : 'Create your account'}
      </h1>
      {complete ? (
        <p className="text-sm text-muted-foreground">
          Confirm your details to continue with your existing account.
        </p>
      ) : (
        <>
          <div className="rounded-xl bg-white/5 p-4 text-sm space-y-2">
            {[d.phone, d.email].filter(Boolean).map((v) => (
              <p key={v}>
                {v} <span className="text-emerald-400">✓ Verified</span>
              </p>
            ))}
            {!mode && (!d.phone || !d.email) && (
              <button className="text-brand-pink" onClick={() => setMode('add')}>
                + Add {d.phone ? 'email address' : 'mobile number'} (optional)
              </button>
            )}
            {!mode && (
              <button
                type="button"
                className="block text-xs text-white/60 hover:text-white/90 focus-visible:underline"
                onClick={() => setMode('link')}
              >
                Link to existing account
              </button>
            )}
          </div>
          {mode && <SmsLogin mode={mode} onCancel={() => setMode(undefined)} />}
        </>
      )}
      <form
        hidden={!!mode}
        className="space-y-4 text-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const form = new FormData(e.currentTarget);
          form.set('ticket', d.ticket);
          form.set('country', country);
          if (photo) form.set('avatar', photo);
          form.set('usePicture', preview ? 'yes' : 'no');
          setBusy(true);
          try {
            receive((await api.post('/auth/register', form)).data.data);
          } catch (e) {
            toast.error(apiError(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {!complete && (
          <div className="flex items-center gap-4">
            <label className="group flex cursor-pointer items-center gap-4">
              <span className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/15 bg-white/5 group-hover:border-brand-pink group-focus-within:ring-2 group-focus-within:ring-brand-pink">
                {preview ? (
                  <img alt="Profile preview" className="h-full w-full object-cover" src={preview} />
                ) : (
                  <Camera className="h-7 w-7 text-white/40" aria-hidden />
                )}
              </span>
              <span className="space-y-1">
                <span className="block font-medium">
                  {preview ? 'Change photo' : 'Profile photo'}
                </span>
                <span className="block text-xs text-white/60">
                  {preview ? 'Tap to replace' : 'Optional · Tap to add'}
                </span>
              </span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setPhoto(file);
                    setPreview(URL.createObjectURL(file));
                  }
                  e.target.value = '';
                }}
              />
            </label>
            {preview && (
              <button
                type="button"
                className="text-xs text-white/60 hover:text-white"
                onClick={() => {
                  setPhoto(undefined);
                  setPreview(undefined);
                }}
              >
                Remove
              </button>
            )}
          </div>
        )}
        <label className="block">
          Name
          <Input
            name="displayName"
            readOnly={complete && !!d.displayName}
            autoComplete="nickname"
            required
            minLength={2}
            maxLength={60}
            defaultValue={d.displayName}
          />
        </label>
        <label className="block">
          Date of birth · 18+
          <Input name="dob" type="date" required readOnly={!!d.dob} defaultValue={d.dob} />
        </label>
        {complete && d.gender ? (
          <>
            <input type="hidden" name="gender" value={d.gender} />
            <p>Gender · {formatGender(d.gender as Gender)}</p>
          </>
        ) : (
          <label className="block">
            Gender
            <select
              name="gender"
              required
              className="block w-full bg-card rounded-xl border border-white/15 p-3"
              defaultValue={d.gender || ''}
            >
              <option disabled value="">
                Choose gender
              </option>
              {Object.values(Gender).map((g) => (
                <option key={g} value={g}>
                  {formatGender(g)}
                </option>
              ))}
            </select>
          </label>
        )}
        {complete && d.country ? (
          <p>Country · {country}</p>
        ) : (
          <div>
            Country
            <CountrySelect value={country} onChange={setCountry} />
          </div>
        )}
        {!complete && d.email && (
          <>
            <label className="flex gap-2">
              <input
                type="checkbox"
                checked={showPassword}
                onChange={(e) => toggle(e.target.checked)}
              />
              Set a password for email login (optional)
            </label>
            {showPassword && (
              <PasswordInput
                name="password"
                required
                minLength={10}
                maxLength={72}
                placeholder="10–72 characters"
                autoComplete="new-password"
              />
            )}
          </>
        )}
        <label className="block">
          <input required name="terms" type="checkbox" value="yes" /> I agree to the{' '}
          <Link className="underline" target="_blank" href="/terms">
            Terms
          </Link>{' '}
          and{' '}
          <Link className="underline" target="_blank" href="/privacy">
            Privacy Policy
          </Link>
          .
        </label>
        <Button type="submit" className="w-full" loading={busy}>
          {complete ? 'Save and continue' : 'Create account'}
        </Button>
      </form>
      <button
        className="text-sm underline"
        disabled={busy}
        onClick={() => {
          void api.post('/auth/enroll/cancel', { ticket: d.ticket }).catch(() => undefined);
          save(null);
        }}
      >
        Cancel and start again
      </button>
    </div>
  );
}
