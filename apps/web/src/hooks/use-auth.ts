'use client';

import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { type PublicUser } from '@kushlov/types';
import { DEFAULT_COUNTRY } from '@kushlov/utils';
import { api, apiError } from '@/lib/api';
import { signInWithGooglePopup, signOutFirebase } from '@/lib/firebase-auth';
import { useAuthStore } from '@/store/auth';

import { acceptDraft, type Result as AuthResult } from '@/store/enrollment';
export function useAuthResult() {
  const setAuth = useAuthStore((s) => s.setAuth);
  const router = useRouter();
  return (data: AuthResult) => {
    acceptDraft(data);
    if ('ticket' in data) {
      router.replace('/register');
      return;
    }
    setAuth(data.user, data.accessToken, data.refreshToken);
    redirectAfterLogin(router, data.user);
  };
}
function redirectAfterLogin(router: ReturnType<typeof useRouter>, user: PublicUser) {
  if (user.role === 'admin') {
    router.push('/admin');
    return;
  }
  const next =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('next') : null;
  if (
    next &&
    /^\/(?![\\/])/.test(next) &&
    !next.startsWith('/login') &&
    !next.startsWith('/admin')
  ) {
    router.push(next);
  } else {
    router.push('/discover');
  }
}

export function useLogin() {
  const receive = useAuthResult();
  return useMutation({
    mutationFn: async (
      payload:
        | { email: string; password: string }
        | { phone: string; code: string }
        | { email: string; code: string },
    ) => {
      const res = await api.post(
        'phone' in payload
          ? '/auth/sms/verify'
          : 'code' in payload
            ? '/auth/email-otp/verify'
            : '/auth/login',
        payload,
      );
      return res.data.data as AuthResult;
    },
    onSuccess: receive,
    onError: (err) => toast.error(apiError(err)),
  });
}

export function useGoogleLogin() {
  const receive = useAuthResult();
  const user = useAuthStore((s) => s.user);
  return useMutation({
    mutationFn: async () => {
      const firebaseIdToken = await signInWithGooglePopup();
      const res = await api.post('/auth/google', {
        idToken: firebaseIdToken,
        country: user?.country ?? DEFAULT_COUNTRY,
      });
      return res.data.data as AuthResult;
    },
    onSuccess: receive,
    onError: (err: unknown) => {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        toast.message('Google sign-in cancelled');
        return;
      }
      if (code === 'auth/network-request-failed') {
        toast.error('Network error. Check your connection and try again.');
        return;
      }
      if (code === 'auth/unauthorized-domain') {
        toast.error(
          'This domain is not authorized for Google sign-in. Add it in Firebase Authentication → Settings → Authorized domains.',
        );
        return;
      }
      if (code === 'auth/popup-blocked') {
        toast.error('Google sign-in popup was blocked. Allow popups for this site and try again.');
        return;
      }
      toast.error(apiError(err) || 'Google authentication failed');
    },
  });
}

export function useLogout() {
  const clear = useAuthStore((s) => s.clear);
  const router = useRouter();
  return useMutation({
    mutationFn: async () => {
      await signOutFirebase();
      await api.post('/auth/logout');
    },
    onSettled: () => {
      clear();
      router.push('/login');
    },
  });
}
