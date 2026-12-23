import type { PublicUser } from '@kushlov/types';
type Session = { user: PublicUser; accessToken: string; refreshToken: string };
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
export type Draft = {
  status: 'REGISTRATION_REQUIRED' | 'PROFILE_COMPLETION_REQUIRED';
  ticket: string;
  expires: string;
  phone?: string;
  email?: string;
  displayName?: string;
  gender?: string;
  dob?: string;
  country?: string;
  picture?: string;
};
export type Result = Session | Draft;
export const useEnrollment = create<{ draft: Draft | null; save: (draft: Draft | null) => void }>()(
  persist((set) => ({ draft: null, save: (draft) => set({ draft }) }), {
    name: 'kushlov.enrollment.v1',
    storage: createJSONStorage(() => sessionStorage),
    skipHydration: true,
  }),
);
export function acceptDraft(result: Result) {
  const draft = 'ticket' in result ? result : null;
  useEnrollment.getState().save(draft);
  return draft;
}
