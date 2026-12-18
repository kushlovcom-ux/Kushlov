import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';
import mongoose, { Schema } from 'mongoose';
import { LiveParticipant, LiveStream } from '../models';
import { asyncHandler } from '../utils/asyncHandler';
import { ok } from '../utils/response';
import { ApiError } from '../utils/ApiError';

const schema = new Schema({
  audience: { type: String, required: true },
  event: { type: String, required: true },
  payload: Schema.Types.Mixed,
  at: { type: Date, required: true, expires: 120 },
});
schema.index({ audience: 1, at: 1, _id: 1 });
const Event = mongoose.model('WebEvent', schema);
const focusSchema = new Schema({
  _id: String,
  user: String,
  conversation: String,
  until: { type: Date, expires: 0 },
});
focusSchema.index({ user: 1, conversation: 1, until: 1 });
const Focus = mongoose.model('WebChatFocus', focusSchema);
let ready: Promise<unknown> | undefined;
function indexes() {
  return (ready ??= Promise.all([Event.createIndexes(), Focus.createIndexes()]).catch((e) => {
    ready = undefined;
    throw e;
  }));
}
type Delivery = { audience: string; event: string; payload: unknown };
const pending = new AsyncLocalStorage<Delivery[]>();
const closed = new WeakSet<Delivery[]>();
async function store(events: Delivery[]) {
  try {
    await indexes();
    const at = new Date();
    await Event.insertMany(
      events.map((e) => ({ ...e, at })),
      { ordered: false },
    );
  } catch {
    console.error('Web event delivery failed');
  }
}
// Flush once before the serverless invocation returns, including large live-room fanouts.
export const bufferEvents: RequestHandler = (_req, res, next) => {
  const events: Delivery[] = [];
  const json = res.json.bind(res);
  let finished = false;
  res.json = (body) => {
    finished = true;
    closed.add(events);
    if (!events.length) return json(body);
    void store(events.splice(0)).then(() => json(body));
    return res;
  };
  res.on('finish', () => {
    if (!finished && events.length) void store(events.splice(0));
  });
  pending.run(events, next);
};
export function enqueue(audience: string, event: string, payload: unknown) {
  const delivery = { audience, event, payload };
  const batch = pending.getStore();
  if (batch && !closed.has(batch)) batch.push(delivery);
  else void store([delivery]);
}
export async function webChatFocused(user: string, conversation: string) {
  return Boolean(
    await Focus.exists({ user, conversation, until: { $gt: new Date() } }).catch(() => false),
  );
}
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);
export const pollEvents = asyncHandler(async (req, res) => {
  const user = req.user!.id;
  const { since, liveId, focus, tab } = req.body ?? {};
  if (
    (since != null && !Number.isSafeInteger(since)) ||
    (liveId != null && !validId(liveId)) ||
    (focus !== undefined && (!validId(tab) || (focus !== null && !validId(focus))))
  )
    throw ApiError.badRequest('Invalid event request');
  await indexes();
  const now = Date.now();
  const rooms = ['user:' + user];
  if (liveId) {
    const member =
      (await LiveParticipant.exists({ liveStream: liveId, user, leftAt: { $exists: false } })) ||
      (await LiveStream.exists({ _id: liveId, $or: [{ host: user }, { coHost: user }] }));
    if (member) rooms.push('live:' + liveId);
  }
  if (focus !== undefined) {
    const _id = user + ':' + tab;
    if (focus === null) await Focus.deleteOne({ _id });
    else
      await Focus.updateOne(
        { _id },
        { $set: { user, conversation: focus, until: new Date(now + 25000) } },
        { upsert: true },
      );
  }
  const from = new Date(Math.max(now - 90000, Math.min(since ?? now, now) - 3000));
  const events = await Event.find({
    audience: { $in: rooms },
    at: { $gte: from, $lte: new Date(now) },
  })
    .sort({ at: -1, _id: -1 })
    .limit(200)
    .select('_id event payload')
    .lean();
  res.setHeader('Cache-Control', 'private, no-store');
  return ok(res, { cursor: now, events: events.reverse() });
});
