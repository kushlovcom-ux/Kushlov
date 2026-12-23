import { z } from 'zod';
import { Gender } from '@kushlov/types';

export const password = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(72)
  .refine((v) => Buffer.byteLength(v) <= 72, 'Password exceeds 72 bytes');
export function ageAt(dob: Date, now = new Date()) {
  const year = now.getUTCFullYear();
  return (
    year -
    dob.getUTCFullYear() -
    Number(Date.UTC(year, dob.getUTCMonth(), dob.getUTCDate()) > now.getTime())
  );
}
export const birthDate = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d$/)
  .refine((v) => {
    const date = new Date(v);
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === v &&
      ageAt(date) >= 18 &&
      ageAt(date) <= 120
    );
  }, 'Enter a valid birthday. You must be at least 18.');
export const registerSchema = z.object({
  ticket: z.string().length(64),
  displayName: z.string().trim().min(2).max(60),
  gender: z.nativeEnum(Gender),
  country: z.string().trim().min(2).max(80),
  dob: birthDate,
  terms: z.literal('yes'),
  password: password.optional(),
  usePicture: z.enum(['yes', 'no']).optional(),
});
export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const forgotSchema = z.object({ email: z.string().email() });

export const resetSchema = z.object({
  token: z.string().min(10),
  password,
});

export const googleSchema = z.object({
  idToken: z.string().min(10),
  country: z.string().min(2).max(80).optional(),
});
