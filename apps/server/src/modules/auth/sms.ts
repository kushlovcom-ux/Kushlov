import { z } from 'zod';
import { sendLoginCode } from '../../utils/mailer';
import { randomInt, randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';
import { env } from '../../config/env';
import { ApiError } from '../../utils/ApiError';

import { User } from '../../models';
const codes = mongoose.model(
  'SmsChallenge',
  new Schema({
    _id: String,
    nonce: String,
    scope: String,
    digest: String,
    attempts: Number,
    next: Date,
    expires: { type: Date, expires: 0 },
  }),
);
let ready: Promise<unknown> | undefined;
async function indexes() {
  ready ??= Promise.all([
    User.collection.createIndex({ verifiedPhone: 1 }, { unique: true, sparse: true }),
    codes.createIndexes(),
  ]).catch((e) => {
    ready = undefined;
    throw e;
  });
  await ready;
}
function phoneOf(value: unknown) {
  if (typeof value !== 'string' || !/^(?:\+91)?[6-9]\d{9}$/.test(value))
    throw ApiError.badRequest('Enter a 10-digit Indian mobile number');
  return '+91' + value.slice(-10);
}
function hash(nonce: string, code: string) {
  return createHmac('sha256', env.JWT_SECRET)
    .update('sms:' + nonce + ':' + code)
    .digest('hex');
}
function smsConfig() {
  const {
    SMS_API_URL: url,
    SMS_USERNAME: user,
    SMS_PASSWORD: key,
    SMS_SENDER_ID: senderid,
    SMS_ACCOUNT_USAGE_TYPE_ID: accusage,
    SMS_LOGIN_TEMPLATE: template,
  } = process.env;
  if (!url || !user || !key || !senderid || !accusage || !template?.includes('{otp}')) {
    const missing = Object.entries({
      url,
      user,
      key,
      senderid,
      accusage,
      template: template?.includes('{otp}'),
    })
      .filter(([, value]) => !value)
      .map(([name]) => name);
    console.error('SMS configuration missing or invalid', missing.join(','));
    return null;
  }
  return { url, user, key, senderid, accusage, template };
}
export function smsConfigured() {
  return Boolean(smsConfig());
}
async function send(
  phone: string,
  code: string,
  config: NonNullable<ReturnType<typeof smsConfig>>,
) {
  const { url, user, key, senderid, accusage, template } = config;
  try {
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:') throw Error();
    endpoint.search = new URLSearchParams({
      user,
      key,
      senderid,
      accusage,
      mobile: phone,
      message: template.replace('{otp}', code),
    }).toString();
    const response = await fetch(endpoint, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw Error('HTTP ' + response.status);
    const raw = await response.text();
    let [status, reason] = raw
      .trim()
      .split(',')
      .map((x) => x.trim());
    if (raw.trimStart().startsWith('{')) {
      const sms = JSON.parse(raw).smslist.sms;
      const item = Array.isArray(sms) ? sms[0] : sms;
      status = item.status;
      reason = item.code === '000' ? 'success' : item.reason;
    }
    if (!/^(sent|success)$/i.test(status ?? '') || !/^success$/i.test(reason ?? '')) throw Error();
  } catch (e) {
    if (process.env.NODE_ENV === 'test' && e instanceof Error)
      console.warn(
        'SMS gateway error',
        (e.cause as NodeJS.ErrnoException)?.code ||
          (/^HTTP \d+$/.test(e.message) ? e.message : 'provider rejected request'),
      );
    throw new ApiError(503, 'SMS delivery failed. Try again in a minute.');
  }
}
function duplicate(e: unknown) {
  return e instanceof Error && 'code' in e && e.code === 11000;
}
export async function requestSms(value: unknown, owner?: string) {
  const phone = phoneOf(value);
  const config = smsConfig();
  if (!config) throw new ApiError(503, 'SMS login is temporarily unavailable');
  await indexes();
  const link = await User.findOne({ verifiedPhone: phone }).select('_id');
  if (owner && link && String(link._id) !== owner)
    throw ApiError.badRequest('Number already linked. Sign in with that number instead.');
  const scope = owner ? 'link:' + owner : 'login:' + (link ? link._id : 'new');
  await issueCode(phone, scope, (code) => send(phone, code, config));
}
async function issueCode(key: string, scope: string, deliver: (code: string) => Promise<void>) {
  const code = String(randomInt(100000, 1000000)),
    nonce = randomUUID();
  // MongoDB also runs TTL cleanup. Use its clock across serverless workers.
  try {
    const reserved = await codes.findOneAndUpdate(
      { _id: key },
      [
        {
          $replaceWith: {
            $cond: [
              { $gt: ['$next', '$$NOW'] },
              '$$ROOT',
              {
                _id: key,
                nonce,
                scope,
                attempts: 0,
                next: { $add: ['$$NOW', 60000] },
                expires: { $add: ['$$NOW', 300000] },
              },
            ],
          },
        },
      ],
      { upsert: true, new: true },
    );
    if (reserved?.nonce !== nonce)
      throw new ApiError(429, 'Wait a minute before requesting another code');
  } catch (e) {
    if (duplicate(e)) throw new ApiError(429, 'Wait a minute before requesting another code');
    throw e;
  }
  await deliver(code);
  const activation = await codes.updateOne({ _id: key, nonce }, [
    { $set: { digest: hash(nonce, code), expires: { $add: ['$$NOW', 300000] } } },
  ]);
  if (activation.matchedCount !== 1)
    throw new ApiError(503, 'Code could not be activated. Request a new code.');
}
export async function verifySms(value: unknown, code: unknown, owner?: string) {
  const phone = phoneOf(value);
  const digits = typeof code === 'string' ? code.trim() : '';
  if (!/^\d{6}$/.test(digits)) throw ApiError.badRequest('Enter the six-digit code');
  await indexes();
  const link = await User.findOne({ verifiedPhone: phone }).select('_id');
  const scope = owner ? 'link:' + owner : 'login:' + (link ? link._id : 'new');
  await consumeCode(phone, scope, digits);
  if (owner) {
    try {
      const result = await User.updateOne(
        { _id: owner, $or: [{ verifiedPhone: phone }, { verifiedPhone: { $exists: false } }] },
        { $set: { verifiedPhone: phone } },
      );
      if (!result.matchedCount) throw ApiError.badRequest('Account already linked');
    } catch (e) {
      if (duplicate(e)) throw ApiError.badRequest('Number or account already linked');
      throw e;
    }
    return { id: owner };
  }
  return { id: link ? String(link._id) : undefined, phone };
}

async function consumeCode(key: string, scope: string, digits: string) {
  const challenge = await codes.findById(key).read('primary').lean();
  const expired = () =>
    ApiError.badRequest('No active code. Request a new code and use the latest code.');
  if (!challenge?.nonce || !challenge.digest || challenge.scope !== scope) throw expired();
  const locked = () => ApiError.badRequest('Too many attempts. Request a new code.');
  if ((challenge.attempts ?? 0) >= 5) throw locked();
  const candidate = hash(challenge.nonce, digits);
  const matches =
    challenge.digest.length === candidate.length &&
    timingSafeEqual(Buffer.from(challenge.digest), Buffer.from(candidate));
  // Bind both success and failure to this exact challenge. Concurrent resends,
  // replay and a fifth failed attempt cannot consume or update a newer code.
  const result = await codes.updateOne(
    {
      _id: key,
      scope,
      nonce: challenge.nonce,
      digest: challenge.digest,
      attempts: { $lt: 5 },
      $expr: { $gt: ['$expires', '$$NOW'] },
    },
    matches ? { $unset: { digest: 1 } } : { $inc: { attempts: 1 } },
  );
  if (result.modifiedCount !== 1) throw expired();
  if (!matches) {
    if (challenge.attempts === 4) throw locked();
    throw ApiError.badRequest('Code does not match. Check the latest message and try again.');
  }
}
async function emailAccount(value: unknown) {
  const parsed = z.string().trim().max(254).email().toLowerCase().safeParse(value);
  if (!parsed.success) throw ApiError.badRequest('Enter a valid email address');
  const email = parsed.data;
  await indexes();
  const user = await User.findOne({ email, authProvider: { $ne: 'sms' }, role: { $ne: 'admin' } });
  return { user, email, key: 'email:' + email, scope: 'email-login:' + user?._id };
}
export async function requestEmail(value: unknown) {
  const { user, email, key, scope } = await emailAccount(value);
  if (user)
    await issueCode(key, scope, async (code) => {
      try {
        await sendLoginCode(email, code);
      } catch {
        throw new ApiError(503, 'Email delivery failed. Try again in a minute.');
      }
    });
}
export async function verifyEmail(value: unknown, code: unknown) {
  const { user, key, scope } = await emailAccount(value);
  const digits = typeof code === 'string' ? code.trim() : '';
  if (!/^\d{6}$/.test(digits)) throw ApiError.badRequest('Enter the six-digit code');
  await consumeCode(key, scope, digits);
  return user;
}
