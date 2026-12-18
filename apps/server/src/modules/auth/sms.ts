import { randomInt, randomUUID, createHmac } from 'node:crypto';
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
  const code = String(randomInt(100000, 1000000)),
    nonce = randomUUID();
  const now = Date.now();
  try {
    await codes.updateOne(
      { _id: phone, next: { $lte: new Date(now) } },
      {
        $set: {
          nonce,
          scope,
          attempts: 0,
          next: new Date(now + 60000),
          expires: new Date(now + 300000),
        },
        $unset: { digest: 1 },
      },
      { upsert: true },
    );
  } catch (e) {
    if (duplicate(e)) throw new ApiError(429, 'Wait a minute before requesting another code');
    throw e;
  }
  await send(phone, code, config);
  await codes.updateOne({ _id: phone, nonce }, { $set: { digest: hash(nonce, code) } });
}
export async function verifySms(value: unknown, code: unknown, owner?: string) {
  const phone = phoneOf(value);
  const invalid = () => ApiError.badRequest('Invalid or expired code');
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalid();
  await indexes();
  const link = await User.findOne({ verifiedPhone: phone }).select('_id');
  const scope = owner ? 'link:' + owner : 'login:' + (link ? link._id : 'new');
  const filter = { _id: phone, scope, expires: { $gt: new Date() }, digest: { $exists: true } };
  const challenge = await codes.findOneAndUpdate(
    { ...filter, attempts: { $lt: 5 } },
    { $inc: { attempts: 1 } },
  );
  if (!challenge?.nonce) throw invalid();
  const consumed = await codes.updateOne(
    { ...filter, nonce: challenge.nonce, digest: hash(challenge.nonce, code) },
    { $unset: { digest: 1 } },
  );
  if (!consumed.modifiedCount) throw invalid();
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
