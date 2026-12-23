import { Request, Response } from 'express';
import { AccountStatus, Role } from '@kushlov/types';
import mongoose from 'mongoose';
import type { IUser } from '../../models/user.model';
import {
  completion,
  pending,
  privateUser,
  finish,
  realEmail,
  ticketFor,
  consume,
  destination,
  sendCode,
  verifyCode,
  maskPhone,
  maskEmail,
} from './enrollment';
import { User } from '../../models';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { ok } from '../../utils/response';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../../utils/jwt';
import { comparePassword, createResetToken, hashPassword, hashToken } from '../../utils/password';
import { setRefreshCookie, clearRefreshCookie } from '../../utils/cookies';
import { sendMail, passwordResetEmail } from '../../utils/mailer';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import {
  describeFirebaseTokenProblem,
  firebaseAdminProjectId,
  isFirebaseConfigured,
  peekJwtPayload,
  verifyFirebaseIdToken,
} from '../../config/firebase';
import { requestEmail, verifyEmail, requestSms, verifySms } from './sms';

function issueTokens(user: { id: string; role: Role; tokenVersion: number }) {
  const payload = {
    profileChecked: true,
    sub: user.id,
    role: user.role,
    tokenVersion: user.tokenVersion,
  };
  return {
    accessToken: signAccessToken(payload),
    refreshToken: signRefreshToken(payload),
  };
}

/** Block banned / suspended / deleted accounts from login and refresh. */
function assertAccountAllowed(user: { status: AccountStatus; suspendedUntil?: Date | null }) {
  if (user.status === AccountStatus.Deleted) {
    throw ApiError.unauthorized('Account not found');
  }
  if (user.status === AccountStatus.Banned) {
    throw ApiError.forbidden('Account banned');
  }
  if (user.status === AccountStatus.Suspended) {
    // No end date = indefinite suspension. Past end date = allow login again.
    if (!user.suspendedUntil || user.suspendedUntil > new Date()) {
      throw ApiError.forbidden('Account suspended');
    }
  }
}

function requireEnrollmentClient(res: Response) {
  if (res.req.query.flow !== '2')
    throw new ApiError(426, 'Update KushLov or use the website to complete registration.');
}
export async function loginResult(res: Response, user: IUser, allowAdmin = false) {
  if (user.role === Role.Admin && !allowAdmin)
    throw ApiError.unauthorized('Use your usual sign-in method');
  assertAccountAllowed(user);
  const missing = await completion(user);
  if (missing) {
    requireEnrollmentClient(res);
    clearRefreshCookie(res);
    return ok(res, await pending({}, user, missing.profile));
  }
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
  const tokens = issueTokens({ id: user.id, role: user.role, tokenVersion: user.tokenVersion });
  setRefreshCookie(res, tokens.refreshToken);
  return ok(
    res,
    { status: 'LOGIN_SUCCESS', user: privateUser(user), ...tokens, token: tokens.accessToken },
    'Logged in',
  );
}
export const register = asyncHandler(async (req, res) => {
  const user = await finish(req.body, req.file, assertAccountAllowed);
  return loginResult(res, user);
});
export const emailRequest = asyncHandler(async (req, res) => {
  await requestEmail(req.body?.email);
  return ok(res, null, 'Check your email');
});
export const emailVerify = asyncHandler(async (req, res) => {
  const user = await verifyEmail(req.body?.email, req.body?.code);
  if (!user) {
    requireEnrollmentClient(res);
    clearRefreshCookie(res);
    return ok(res, await pending(destination({ email: req.body.email })));
  }
  assertAccountAllowed(user);
  if (!user.emailVerified) {
    await User.updateOne(
      { _id: user._id, email: user.email },
      { $set: { emailVerified: true, emailVerifiedAt: new Date() } },
    );
    user.emailVerified = true;
  }
  return loginResult(res, user);
});
export const smsRequest = asyncHandler(async (req, res) => {
  await requestSms(req.body?.phone);
  return ok(res, null, 'Check your messages');
});
export const smsVerify = asyncHandler(async (req, res) => {
  const verified = await verifySms(req.body?.phone, req.body?.code);
  if (!verified.id) {
    requireEnrollmentClient(res);
    clearRefreshCookie(res);
    return ok(res, await pending({ phone: verified.phone }));
  }
  const user = await User.findOne({ _id: verified.id, verifiedPhone: verified.phone });
  if (!user) throw ApiError.conflict('Number changed. Sign in again');
  return loginResult(res, user);
});

// A second OTP either adds an unused contact to a draft or proves ownership
// of an existing account. Linking never replaces an occupied contact slot.
export const cancelEnrollment = asyncHandler(async (req, res) => {
  const draft = await ticketFor(req.body?.ticket);
  await draft.deleteOne();
  return ok(res, null, 'Registration cancelled');
});
export const enrollContact = asyncHandler(async (req, res) => {
  const { ticket, mode, step, code } = req.body;
  const t = await ticketFor(ticket);
  if (t.owner || !['link', 'add'].includes(mode))
    throw ApiError.badRequest('Start registration again');
  const d = destination(req.body);
  const scope = mode + ':' + t._id;
  if (step === 'request') {
    await sendCode(d, scope);
    return ok(res, null, 'Check your messages');
  }
  if (step !== 'verify') throw ApiError.badRequest('Request a verification code');
  const id = await verifyCode(d, code, scope);
  if (mode === 'add') {
    if (id) throw ApiError.conflict('Already registered. Use Link to existing account.');
    if ((d.email && t.email) || (d.phone && t.phone)) throw ApiError.conflict('Already verified');
    const saved = await t.updateOne({ $set: d });
    if (!saved.matchedCount) throw ApiError.conflict('Start again');
    return ok(res, { email: maskEmail(t.email || d.email), phone: maskPhone(t.phone || d.phone) });
  }
  if (!id) throw ApiError.badRequest('Use a contact already registered on your account');
  await mongoose.connection.transaction(async (session) => {
    const proof = await consume(ticket, session);
    const user = await User.findOne({
      _id: id,
      ...(d.phone ? { verifiedPhone: d.phone } : { email: d.email }),
    })
      .select('+verifiedPhone')
      .session(session);
    if (!user || user.role === Role.Admin) throw ApiError.forbidden();
    assertAccountAllowed(user);
    if (
      (proof.phone && user.verifiedPhone) ||
      (proof.email && realEmail(user.email)) ||
      (proof.uid && user.firebaseUid)
    )
      throw ApiError.conflict('Sign in first and change the linked contact in your profile');
    const set = {
      ...(proof.phone ? { verifiedPhone: proof.phone, phoneVerifiedAt: new Date() } : {}),
      ...(proof.email ? { email: proof.email } : {}),
      ...(proof.email || d.email ? { emailVerified: true, emailVerifiedAt: new Date() } : {}),
      ...(proof.uid ? { firebaseUid: proof.uid } : {}),
    };
    await User.updateOne({ _id: id }, { $set: set, $inc: { tokenVersion: 1 } }, { session });
  });
  return loginResult(res, await User.findById(id).orFail());
});
export const login = asyncHandler(async (req, res) => {
  const user = await User.findOne({ email: req.body.email.trim().toLowerCase() }).select(
    '+password',
  );
  if (
    !user?.password ||
    !realEmail(user.email) ||
    !(await comparePassword(req.body.password, user.password))
  )
    throw ApiError.unauthorized('Invalid credentials');
  return loginResult(res, user, true);
});

function extractGoogleLoginToken(req: Request): string {
  const fromBody = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
  const bodyToken = fromBody.replace(/^Bearer\s+/i, '');
  if (bodyToken && bodyToken !== 'undefined' && bodyToken !== 'null') return bodyToken;

  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const fromHeader = header.slice('Bearer '.length).trim();
    if (fromHeader && fromHeader !== 'undefined' && fromHeader !== 'null') return fromHeader;
  }
  return '';
}

function publicFirebaseVerifyMessage(err: unknown, token: string): string {
  const precheck = describeFirebaseTokenProblem(token);
  if (precheck) return precheck;
  const code = (err as { code?: string })?.code ?? '';
  const msg = err instanceof Error ? err.message : '';
  if (code === 'auth/id-token-expired' || /id token has expired/i.test(msg)) {
    return 'Authentication session expired';
  }
  if (/incorrect ["']aud["']|audience|issuer|project/i.test(msg)) {
    return 'Firebase project configuration mismatch';
  }
  return 'Firebase ID token verification failed';
}

/** POST /auth/google — verify Firebase ID token and issue app JWT session. */
export const googleLogin = asyncHandler(async (req: Request, res: Response) => {
  if (!isFirebaseConfigured()) {
    throw ApiError.internal('Google sign-in is not configured on the server');
  }

  const idToken = extractGoogleLoginToken(req);
  if (!idToken) {
    throw ApiError.unauthorized('Firebase ID token is missing');
  }

  const obvious = describeFirebaseTokenProblem(idToken);
  if (obvious) {
    logger.warn(
      {
        reason: obvious,
        tokenIss: peekJwtPayload(idToken)?.iss,
        tokenAud: peekJwtPayload(idToken)?.aud,
        adminProjectId: firebaseAdminProjectId(),
      },
      'Rejected Google login token before verifyIdToken',
    );
    throw ApiError.unauthorized(obvious);
  }

  let decoded;
  try {
    decoded = await verifyFirebaseIdToken(idToken);
  } catch (err) {
    const firebaseMessage = err instanceof Error ? err.message : String(err);
    const claims = peekJwtPayload(idToken);
    logger.warn(
      {
        code: (err as { code?: string })?.code,
        firebaseMessage,
        tokenIss: claims?.iss,
        tokenAud: claims?.aud,
        adminProjectId: firebaseAdminProjectId(),
      },
      'Firebase ID token verification failed',
    );
    if (
      /not configured|private key|PEM|credential/i.test(firebaseMessage) &&
      !(err as { code?: string })?.code?.startsWith('auth/')
    ) {
      throw ApiError.internal('Google authentication failed');
    }
    throw ApiError.unauthorized(publicFirebaseVerifyMessage(err, idToken));
  }

  const uid = decoded.uid;
  const email = decoded.email?.toLowerCase();
  const name = decoded.name?.trim();
  const picture = decoded.picture;
  const emailVerified = decoded.email_verified ?? false;

  if (
    !email ||
    !realEmail(email) ||
    !emailVerified ||
    decoded.firebase.sign_in_provider !== 'google.com'
  )
    throw ApiError.badRequest('Use a verified Google account');
  const user = await User.findOne({ firebaseUid: uid });
  if (user) return loginResult(res, user);
  if (await User.exists({ email }))
    throw ApiError.conflict('Sign in with your email first. Connect Google in Edit Profile.');
  requireEnrollmentClient(res);
  clearRefreshCookie(res);
  return ok(res, await pending({ uid, email, name, picture }));
});

export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const token = req.cookies?.refreshToken ?? req.body?.refreshToken;
  if (!token) throw ApiError.unauthorized('No refresh token');

  let payload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    throw ApiError.unauthorized('Invalid refresh token');
  }

  const user = await User.findById(payload.sub);
  if (!user || user.tokenVersion !== payload.tokenVersion) {
    throw ApiError.unauthorized('Session expired');
  }

  assertAccountAllowed(user);
  const incomplete = await completion(user);
  if (incomplete) {
    clearRefreshCookie(res);
    if (req.query.flow !== '2')
      throw ApiError.unauthorized('Update KushLov to complete your profile');
    return ok(res, await pending({}, user, incomplete.profile));
  }

  const tokens = issueTokens({
    id: user._id.toString(),
    role: user.role,
    tokenVersion: user.tokenVersion,
  });
  setRefreshCookie(res, tokens.refreshToken);
  return ok(res, tokens, 'Token refreshed');
});

export const logout = asyncHandler(async (_req: Request, res: Response) => {
  clearRefreshCookie(res);
  return ok(res, null, 'Logged out');
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  const user = await User.findById(req.user!.id);
  if (!user) throw ApiError.notFound('User not found');
  return ok(res, privateUser(user));
});

export const forgotPassword = asyncHandler(async (req: Request, res: Response) => {
  const email = String(req.body.email ?? '')
    .trim()
    .toLowerCase();
  const user = await User.findOne({ email });
  if (!user || !realEmail(user.email)) {
    return ok(res, null, 'If registered, check your email');
  }

  const { raw, hash, expires } = createResetToken();
  await User.updateOne(
    { _id: user._id },
    { $set: { passwordResetToken: hash, passwordResetExpires: expires } },
  );

  const resetUrl = `${env.CLIENT_URL.replace(/\/$/, '')}/reset-password?token=${raw}`;
  const mail = passwordResetEmail(user.displayName, resetUrl);
  try {
    await sendMail({ to: user.email, ...mail });
  } catch (err) {
    // Clear unused token if email failed so the user can retry cleanly.
    await User.updateOne(
      { _id: user._id },
      { $unset: { passwordResetToken: 1, passwordResetExpires: 1 } },
    );
    throw ApiError.badRequest(
      err instanceof Error ? err.message : 'Failed to send reset email. Please try again.',
    );
  }

  return ok(res, null, 'If registered, check your email');
});

export const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  const { token, password } = req.body;
  const user = await User.findOne({
    passwordResetToken: hashToken(token),
    passwordResetExpires: { $gt: new Date() },
  }).select('+passwordResetToken +passwordResetExpires');
  if (!user) throw ApiError.badRequest('Invalid or expired reset token');

  user.password = await hashPassword(password);
  user.emailVerified = true;
  user.emailVerifiedAt = new Date();
  user.passwordResetToken = undefined;
  user.passwordResetExpires = undefined;
  user.tokenVersion += 1; // invalidate all existing sessions
  await user.save();

  clearRefreshCookie(res);
  return ok(res, null, 'Password reset successful, please log in');
});
