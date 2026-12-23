import mongoose, { Schema, type ClientSession } from 'mongoose';
import { randomBytes, randomInt } from 'node:crypto';
import { Role } from '@kushlov/types';
import { Profile, User } from '../../models';
import type { IUser } from '../../models/user.model';
import { ApiError } from '../../utils/ApiError';
import { hashToken, hashPassword } from '../../utils/password';
import { ensureWallet } from '../../services/wallet.service';
import { grantWelcomeGiftIfEligible } from '../../services/welcome-gift.service';
import { generateUniqueUsername } from '../../services/username.service';
import { uploadBuffer } from '../../services/media.service';
import { birthDate, registerSchema } from './auth.validation';
import { phoneOf, requestEmail, requestSms, verifyEmail, verifySms } from './sms';
import { z } from 'zod';

// Only the digest is stored. These credentials are never accepted by JWT middleware.
const Tickets = mongoose.model(
  'Enrollment',
  new Schema({
    _id: String,
    owner: String,
    version: Number,
    phone: String,
    email: String,
    uid: String,
    picture: String,
    name: String,
    expires: { type: Date, expires: 0 },
  }),
);
type Identity = { phone?: string; email?: string; uid?: string; picture?: string; name?: string };
export const realEmail = (email: string) =>
  email && !email.endsWith('@phone.invalid') ? email : '';
export const maskPhone = (phone?: string) => (phone ? '+91 •••••• ' + phone.slice(-4) : '');
export const maskEmail = (email?: string) => (email ? email[0] + '•••@' + email.split('@')[1] : '');
export const privateUser = (u: IUser) => ({ ...(u as any).toPublic(), email: realEmail(u.email) });
let indexReady: Promise<unknown> | undefined;
async function ensureEnrollmentIndexes() {
  // Production disables Mongoose autoIndex. Never drop or rebuild existing indexes.
  indexReady ??= Promise.all([
    Tickets.createIndexes(),
    User.collection.createIndex({ verifiedPhone: 1 }, { unique: true, sparse: true }),
    User.collection.createIndex({ firebaseUid: 1 }, { unique: true, sparse: true }),
    User.collection.createIndex({ email: 1 }, { unique: true }),
    User.collection.createIndex({ username: 1 }, { unique: true }),
  ]).catch((err) => {
    indexReady = undefined;
    throw err;
  });
  await indexReady;
}
export async function pending(
  identity: Identity,
  user?: IUser,
  profile?: { dob?: Date; gender?: string; country?: string } | null,
) {
  await ensureEnrollmentIndexes();
  const ticket = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 15 * 60000);
  await Tickets.create({
    _id: hashToken(ticket),
    ...identity,
    owner: user?.id,
    version: user?.tokenVersion,
    expires,
  });
  const displayName = user
    ? /^user_[a-f\d]{12}$/i.test(user.displayName)
      ? ''
      : user.displayName
    : identity.name;
  const gender = user?.gender || profile?.gender;
  const dob = profile?.dob?.toISOString().slice(0, 10);
  const country = user?.country || profile?.country;
  return {
    status: user ? 'PROFILE_COMPLETION_REQUIRED' : 'REGISTRATION_REQUIRED',
    ticket,
    expires,
    phone: maskPhone(identity.phone),
    email: maskEmail(identity.email),
    displayName,
    gender,
    dob,
    country,
    picture: user?.avatarUrl || identity.picture,
    missingFields: Object.entries({ displayName, gender, dob, country })
      .filter(([, v]) => !v)
      .map(([k]) => k),
  };
}
export async function ticketFor(raw: unknown, session?: ClientSession) {
  if (typeof raw !== 'string' || raw.length !== 64)
    throw ApiError.badRequest('Verify your identity first');
  const doc = await Tickets.findOne({ _id: hashToken(raw), expires: { $gt: new Date() } }).session(
    session ?? null,
  );
  if (!doc) throw ApiError.badRequest('Verification expired. Please sign in again.');
  return doc;
}
export async function consume(raw: string, session: ClientSession) {
  const t = await ticketFor(raw, session);
  if (!(await Tickets.deleteOne({ _id: t._id }, { session })).deletedCount)
    throw ApiError.conflict('Verification already used');
  return t;
}
export async function completion(user: IUser) {
  if (user.role === Role.Admin || user.isSubadmin) return null;
  const p = await Profile.findOne({ user: user._id }).select('+dob gender country');
  if (p?.dob && !birthDate.safeParse(p.dob.toISOString().slice(0, 10)).success)
    throw ApiError.forbidden('Check your date of birth with support. You must be at least 18.');
  if (
    !p?.dob ||
    !(user.gender || p.gender) ||
    !user.country ||
    !user.displayName ||
    /^user_[a-f\d]{12}$/i.test(user.displayName)
  )
    return { profile: p };
  return null;
}
export async function finish(
  body: z.infer<typeof registerSchema>,
  file: Express.Multer.File | undefined,
  check: (user: IUser) => void,
) {
  const { ticket, displayName, gender, country, dob, password } = body;
  const preview = await ticketFor(ticket);
  if (preview.owner && file) throw ApiError.badRequest('Change your photo in Edit Profile');
  if (password && (!preview.email || preview.owner))
    throw ApiError.badRequest('Verify an email before setting a password');
  if (/^user_[a-f\d]{12}$/i.test(displayName)) throw ApiError.badRequest('Choose a personal name');
  const photo = file ? await uploadBuffer(file, 'avatars/signup') : null;
  const passwordHash = password ? await hashPassword(password) : undefined;
  const now = new Date();
  const metadata = { registrationCompletedAt: now, termsAcceptedAt: now, termsVersion: '1' };
  for (let attempt = 0; ; attempt++) {
    const base = displayName
      .toLowerCase()
      .replace(/[^a-z]/g, '')
      .slice(0, 15);
    const username = preview.owner
      ? ''
      : await generateUniqueUsername(
          (!base || /^(admin|support|moderator|system|kushlov)/.test(base) ? 'member' : base) +
            randomInt(1000, 10000),
        );
    try {
      const id = await mongoose.connection.transaction(async (session) => {
        const t = await consume(ticket, session);
        const avatarUrl = photo?.url || (body.usePicture === 'yes' ? t.picture : undefined);
        let user: IUser;
        const profileFields: Record<string, unknown> = { dob: new Date(dob), gender, country };
        if (t.owner) {
          const existing = await User.findById(t.owner).session(session);
          if (!existing || existing.tokenVersion !== t.version)
            throw ApiError.forbidden('Please sign in again');
          check(existing);

          const profile = await Profile.findOne({ user: existing._id })
            .select('+dob')
            .session(session);
          if (
            profile?.dob &&
            existing.gender &&
            existing.displayName &&
            !/^user_[a-f\d]{12}$/i.test(existing.displayName) &&
            existing.country
          )
            throw ApiError.conflict('Profile already completed. Sign in again.');
          if (profile?.dob && profile.dob.toISOString().slice(0, 10) !== dob)
            throw ApiError.badRequest('Contact support to correct your birthday');
          // Never replace credentials, role, balances or an existing photo during completion.
          const missing: Record<string, unknown> = { ...metadata };
          if (!existing.displayName || /^user_[a-f\d]{12}$/i.test(existing.displayName))
            missing.displayName = displayName;
          if (!existing.gender) missing.gender = profile?.gender || gender;
          if (!existing.country) missing.country = profile?.country || country;
          if (profile?.dob) delete profileFields.dob;
          if (profile?.gender) delete profileFields.gender;
          else profileFields.gender = existing.gender || gender;
          if (profile?.country) delete profileFields.country;
          else profileFields.country = existing.country || country;
          await User.updateOne(
            { _id: existing._id },
            { $set: missing },
            { session, runValidators: true },
          );
          user = existing;
        } else {
          if (!t.email && !t.phone) throw ApiError.badRequest('Missing identity');
          user = new User({
            username,
            displayName,
            gender,
            country,
            ...metadata,
            avatarUrl,
            email: t.email || randomBytes(16).toString('hex') + '@phone.invalid',
            emailVerified: !!t.email,
            emailVerifiedAt: t.email ? now : undefined,
            verifiedPhone: t.phone,
            phoneVerifiedAt: t.phone ? now : undefined,
            firebaseUid: t.uid,
            password: passwordHash,
            authProvider: t.uid ? 'google' : t.phone ? 'sms' : 'local',
            role: Role.User,
          });
          await user.save({ session });
        }
        await Profile.updateOne(
          { user: user._id },
          { $set: profileFields },
          { session, upsert: true, runValidators: true },
        );
        if (!t.owner) {
          await ensureWallet(user._id, session);
          await grantWelcomeGiftIfEligible(user._id, session);
        }
        return user._id;
      });
      return await User.findById(id).orFail();
    } catch (err) {
      const e = err as { code?: number; keyPattern?: { username?: number } };
      if (e.code !== 11000) throw err;
      if (!e.keyPattern?.username || attempt >= 3)
        throw ApiError.conflict('Already registered. Sign in with your existing account.');
    }
  }
}

export function destination(body: { phone?: unknown; email?: unknown }) {
  if (body.phone !== undefined) return { phone: phoneOf(body.phone) };
  const email = z.string().trim().email().max(254).toLowerCase().parse(body.email);
  if (!realEmail(email)) throw ApiError.badRequest('Enter a valid email');
  return { email };
}
export async function sendCode(d: Identity, scope: string) {
  if (d.phone) await requestSms(d.phone, scope);
  else await requestEmail(d.email, scope);
}
export async function verifyCode(d: Identity, code: unknown, scope: string) {
  if (d.phone) return (await verifySms(d.phone, code, scope)).id;
  const user = await verifyEmail(d.email, code, scope);
  return user ? String(user._id) : undefined;
}
