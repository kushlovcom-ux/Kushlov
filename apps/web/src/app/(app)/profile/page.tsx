'use client';

import { useRef, useState, useEffect } from 'react';
import Link from 'next/link';
import { AccountSettings, useAccount } from '@/components/AccountSettings';
import { Gender } from '@kushlov/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Camera, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { api, apiError } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { PageHeader } from '@/components/app/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { UserAvatar } from '@/components/common/user-avatar';
import { Badge } from '@/components/ui/badge';
import { LocationSetup } from '@/components/location/location-setup';
import { CountrySelect } from '@/components/ui/country-select';
import { formatGender } from '@/lib/utils';

export default function ProfilePage() {
  const { user, setUser } = useAuthStore();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [displayName, setDisplayName] = useState('');
  const { data: info, refetch, isError } = useAccount(user?.id);
  const [username, setUsername] = useState(''),
    [gender, setGender] = useState(''),
    [state, setStateName] = useState<string>(),
    [city, setCity] = useState<string>();
  const [bio, setBio] = useState('');
  const [country, setCountry] = useState('India');

  const dirty =
    !!user &&
    (username !== user.username ||
      displayName !== user.displayName ||
      gender !== (user.gender || '') ||
      country !== (user.country || 'India') ||
      bio !== (user.bio || '') ||
      state !== undefined ||
      city !== undefined);

  useEffect(() => {
    if (user) {
      setUsername(user.username);
      setGender(user.gender || '');
      {
        setCity(undefined);
        setStateName(undefined);
      }
      setDisplayName(user.displayName);
      setBio(user.bio ?? '');
      setCountry(user.country ?? 'India');
    }
  }, [user?.id, user?.username, user?.displayName, user?.bio, user?.country, user?.gender]);
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (dirty) e.preventDefault();
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = useMutation({
    mutationFn: (removeAvatar: boolean) =>
      api.patch(
        '/users/me',
        removeAvatar
          ? { removeAvatar: true }
          : {
              displayName,
              bio,
              country,
              gender: gender || undefined,
              username: username !== user?.username ? username : undefined,
              state,
              city,
            },
      ),
    onSuccess: (res, removed) => {
      setUser(res.data.data);
      if (!removed) {
        setCity(undefined);
        setStateName(undefined);
      }
      void refetch();
      void qc.invalidateQueries();
      toast.success('Profile updated');
    },
    onError: (e) => toast.error(apiError(e)),
  });

  const uploadAvatar = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api.post('/users/me/avatar', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
    },
    onSuccess: (res) => {
      setUser(res.data.data);
      qc.invalidateQueries();
      void refetch();
      toast.success('Avatar updated');
    },
    onError: (e) => toast.error(apiError(e)),
  });

  return (
    <div>
      <PageHeader title="My Profile" subtitle="Manage how others see you" />

      <div className="mx-auto max-w-xl space-y-6 p-6">
        <div className="flex items-center gap-5">
          <button className="relative" onClick={() => fileRef.current?.click()}>
            <UserAvatar
              name={user?.displayName}
              src={user?.avatarUrl}
              className="h-24 w-24 text-3xl"
            />
            <span className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full bg-brand-gradient">
              <Camera className="h-4 w-4" />
            </span>
          </button>
          <div>
            <button className="text-sm underline" onClick={() => fileRef.current?.click()}>
              Change profile photo
            </button>
            {info?.photo && (
              <button className="block text-sm text-brand-pink" onClick={() => save.mutate(true)}>
                Remove photo
              </button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => e.target.files?.[0] && uploadAvatar.mutate(e.target.files[0])}
          />
          <div>
            <p className="text-lg font-semibold">{user?.displayName}</p>
            <p className="text-sm text-white/40">@{user?.username}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Badge className="capitalize">{user?.role}</Badge>
              {user?.gender ? <Badge variant="secondary">{formatGender(user.gender)}</Badge> : null}
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>Name</Label>
          <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </div>
        <label className="block">
          Username
          <Input
            autoCapitalize="none"
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase())}
          />
        </label>
        <label className="block">
          Gender
          <select
            className="w-full rounded-xl border border-white/15 bg-card p-3"
            value={gender}
            onChange={(e) => setGender(e.target.value)}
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
        {info?.dob && (
          <p className="text-sm">
            Date of birth · {info.dob} (age {info.age})<br />
            Contact support to correct this date.
          </p>
        )}
        <label className="block">
          State (optional)
          <Input
            maxLength={60}
            value={state ?? info?.state ?? ''}
            onChange={(e) => setStateName(e.target.value)}
          />
        </label>
        <label className="block">
          City (optional)
          <Input
            maxLength={60}
            value={city ?? info?.city ?? ''}
            onChange={(e) => setCity(e.target.value)}
          />
        </label>
        <div className="space-y-1.5">
          <Label>Country</Label>
          <CountrySelect value={country} onChange={setCountry} />
          <p className="text-xs text-white/40">India: ₹ · Other countries: $</p>
        </div>
        <div className="space-y-1.5">
          <Label>Bio · {bio.length}/500</Label>
          <Textarea
            maxLength={500}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Tell people about yourself…"
          />
        </div>
        <Button loading={save.isPending} onClick={() => save.mutate(false)}>
          Save changes
        </Button>

        <Button
          variant="ghost"
          onClick={() => {
            if (user) {
              setDisplayName(user.displayName);
              setUsername(user.username);
              setGender(user.gender || '');
              setCountry(user.country || 'India');
              setBio(user.bio || '');
              {
                setCity(undefined);
                setStateName(undefined);
              }
            }
          }}
        >
          Cancel edits
        </Button>
        {isError && (
          <Button variant="outline" onClick={() => void refetch()}>
            Retry account settings
          </Button>
        )}
        {info && <AccountSettings key={user?.id} info={info} bio={user?.bio} />}
        {(user?.role === 'user' || (user?.role === 'host' && !user?.isHostApproved)) && (
          <Link
            href="/become-host"
            className="flex items-center gap-3 rounded-2xl border border-brand-pink/30 bg-brand-pink/10 p-4 transition-colors hover:bg-brand-pink/15"
          >
            <ShieldCheck className="h-6 w-6 shrink-0 text-brand-pink" />
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                {user?.role === 'host' ? 'Host verification' : 'Become a Host'}
              </p>
              <p className="text-xs text-white/50">
                {user?.role === 'host'
                  ? 'Complete or resubmit your 3-step verification'
                  : 'Get verified to go live and earn'}
              </p>
            </div>
          </Link>
        )}

        <LocationSetup compact />
      </div>
    </div>
  );
}
