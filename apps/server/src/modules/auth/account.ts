import mongoose, { Schema } from 'mongoose';
import { Role } from '@kushlov/types';
import { User, Profile } from '../../models';
import { asyncHandler } from '../../utils/asyncHandler';
import { ok } from '../../utils/response';
import { ApiError } from '../../utils/ApiError';
import { hashPassword, hashToken } from '../../utils/password';
import { verifyFirebaseIdToken } from '../../config/firebase';
import { sendMail } from '../../utils/mailer';
import { destination, maskEmail, maskPhone, realEmail, sendCode, verifyCode } from './enrollment';
import { loginResult } from './auth.controller';
import { password, ageAt } from './auth.validation';

const History = mongoose.model(
  'AccountChange',
  new Schema({ user: String, action: String, at: Date }),
);
async function owner(id: string) {
  const u = await User.findById(id).select('+verifiedPhone +password');
  if (!u || u.role === Role.Admin) throw ApiError.forbidden('Use your usual account settings');
  return u;
}
export const details = asyncHandler(async (req, res) => {
  const u = await owner(req.user!.id);
  const p = await Profile.findOne({ user: u._id }).select('+dob city state');
  const email = realEmail(u.email);
  return ok(res, {
    phone: maskPhone(u.verifiedPhone),
    email: maskEmail(email),
    emailVerified: u.emailVerified,
    google: !!u.firebaseUid,
    password: !!u.password,
    photo: !!u.avatarUrl,
    city: p?.city,
    state: p?.state,
    dob: p?.dob?.toISOString().slice(0, 10),
    age: p?.dob ? ageAt(p.dob) : undefined,
  });
});

// Prove control of an existing sign-in method before applying any change.
// Bind challenges to the account, token version, operation and destination.
export const change = asyncHandler(async (req, res) => {
  const u = await owner(req.user!.id);
  const { action, step, via, code, currentCode } = req.body;
  const email = realEmail(u.email);
  const current =
    via === 'phone' && u.verifiedPhone ? { phone: u.verifiedPhone } : email ? { email } : undefined;
  if (!current) throw ApiError.badRequest('Choose an existing sign-in method');
  const isContact = action === 'email' || action === 'phone';
  if (!isContact && !['password', 'connect', 'disconnect'].includes(action))
    throw ApiError.badRequest('Invalid action');
  const d: { phone?: string; email?: string } = isContact
    ? destination({ [action]: req.body[action] })
    : {};
  if (action === 'phone' && !d.phone) throw ApiError.badRequest('Enter your number');
  const scope =
    'account:' + u.id + ':' + u.tokenVersion + ':' + action + ':' + hashToken(JSON.stringify(d));
  if (d.phone && d.phone === u.verifiedPhone)
    throw ApiError.badRequest('This number is already verified');
  const same = d.email === email && !!email && !!current.email;
  if (step === 'request') {
    if (isContact && !same) await sendCode(d, scope + ':new');
    await sendCode(current, scope + ':current');
    return ok(res, { needsNewCode: isContact && !same });
  }
  if (step !== 'verify') throw ApiError.badRequest('Request a verification code');
  const set: Record<string, unknown> = {},
    unset: Record<string, 1> = { passwordResetToken: 1, passwordResetExpires: 1 };
  if (action === 'password') {
    if (!email || (!u.emailVerified && !current.email))
      throw ApiError.badRequest('Verify your email first');
    set.password = await hashPassword(password.parse(req.body.password));
  } else if (action === 'connect') {
    const identity = await verifyFirebaseIdToken(String(req.body.idToken || '')).catch(() => null);
    if (
      !identity?.email_verified ||
      identity.firebase.sign_in_provider !== 'google.com' ||
      !identity.email ||
      u.firebaseUid
    )
      throw ApiError.badRequest('Select an unlinked verified Google account');
    const address = identity.email.toLowerCase();
    if (email && email !== address)
      throw ApiError.conflict('Choose Google with your current email address');
    set.email = address;
    set.emailVerified = true;
    set.emailVerifiedAt = new Date();
    set.firebaseUid = identity.uid;
  } else if (action === 'disconnect') {
    if (!u.firebaseUid || (!u.verifiedPhone && !(email && u.emailVerified)))
      throw ApiError.badRequest('Verify another sign-in method first');
    unset.firebaseUid = 1;
    set.authProvider = u.verifiedPhone ? 'sms' : 'local';
  } else if (d.phone) {
    set.verifiedPhone = d.phone;
    set.phoneVerifiedAt = new Date();
  } else {
    set.email = d.email;
    set.emailVerified = true;
    set.emailVerifiedAt = new Date();
  }
  if ((await verifyCode(current, currentCode, scope + ':current')) !== u.id)
    throw ApiError.forbidden('Account changed. Try again.');
  if (current.email) {
    set.emailVerified = true;
    set.emailVerifiedAt = new Date();
  }
  if (isContact && !same && (await verifyCode(d, code, scope + ':new')))
    throw ApiError.conflict('Already linked to an account');
  await mongoose.connection.transaction(async (session) => {
    const result = await User.updateOne(
      { _id: u._id, tokenVersion: u.tokenVersion },
      { $set: set, $unset: unset, $inc: { tokenVersion: 1 } },
      { session, runValidators: true },
    );
    if (!result.matchedCount) throw ApiError.conflict('Please sign in again');
    await History.create([{ user: u.id, action, at: new Date() }], { session });
  });
  if (email)
    await sendMail({
      to: email,
      subject: 'KushLov account updated',
      text: 'Your sign-in settings changed. Contact support if this was unexpected.',
      html: '<p>Your sign-in settings changed. Contact support if this was unexpected.</p>',
    }).catch(() => undefined);
  const updated = await User.findOne({ _id: u._id, tokenVersion: u.tokenVersion + 1 });
  if (!updated) throw ApiError.unauthorized('Please sign in again');
  return loginResult(res, updated);
});
