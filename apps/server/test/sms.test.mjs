import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import express from 'express';
import mongoose from 'mongoose';
const require = createRequire(import.meta.url);
test('SMS enrollment and passwordless sign-in', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kush-sms-'));
  const db = spawn(
    process.env.MONGOD_BINARY || 'mongod',
    ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', '27835'],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  t.after(async () => {
    await mongoose.disconnect();
    if (db.exitCode === null && db.pid) {
      const ended = once(db, 'exit');
      db.kill();
      await ended;
    }
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Mongo startup timeout')), 15000);
    db.on('error', reject);
    db.stdout.on('data', (b) => {
      if (b.toString().includes('Waiting for connections')) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
  Object.assign(process.env, {
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://127.0.0.1:27835/test',
    JWT_SECRET: 'test-only-long-secret',
    JWT_REFRESH_SECRET: 'test-only-long-refresh',
    SMS_API_URL: 'https://sms.invalid',
    SMS_USERNAME: 'test',
    SMS_PASSWORD: 'test',
    SMS_SENDER_ID: 'test',
    SMS_ACCOUNT_USAGE_TYPE_ID: '1',
    SMS_LOGIN_TEMPLATE: 'Code {otp}',
  });
  const live = process.env.KUSHLOV_LIVE_TEST_PHONE;
  if (live) {
    for (const key of Object.keys(process.env)) if (key.startsWith('SMS_')) delete process.env[key];
  }
  if (!live) process.env.SMTP_HOST = 'smtp.invalid';
  const router = require('../src/modules/auth/auth.routes.ts').default;
  const { User } = require('../src/models/index.ts');
  await mongoose.connect(process.env.MONGODB_URI);
  const app = express();
  app.use(express.json(), router);
  const { authenticate } = require('../src/middleware/auth.ts');
  const { bufferEvents, pollEvents, webChatFocused } = require('../src/socket/feed.ts');
  const { emitToUser, emitToRoom } = require('../src/socket/io.ts');
  app.post('/events/poll', authenticate, pollEvents);
  if (!live)
    app.post('/test-events', authenticate, bufferEvents, (req, res) => {
      emitToUser(req.user.id, 'message:new', { text: 'private' });
      emitToRoom('live:' + req.body.liveId, 'live:gift', { gift: 'rose' });
      res.json({ data: true });
    });
  app.use((e, req, res, next) => res.status(e.statusCode || 500).json({ message: e.message }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const real = global.fetch;
  let code;
  if (!live)
    t.mock.method(global, 'fetch', async (url) => {
      assert.equal(url.hostname, 'sms.invalid');
      code = url.searchParams.get('message').split(' ')[1];
      return new Response('Sent,Success,123');
    });
  const phone = '9000000000';
  async function post(path, body, status, token) {
    const r = await real('http://127.0.0.1:' + server.address().port + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    });
    const result = await r.json();
    assert.equal(r.status, status, path + ' ' + result.message);
    return result.data;
  }
  if (live) {
    const key = crypto.randomUUID();
    const base = 'http://127.0.0.1:' + server.address().port;
    await post('/sms/request', { phone: live }, 200);
    console.log('Provider accepted. Open ' + base + '/' + key);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Code expired')), 300000);
      app.get('/' + key, (req, res) =>
        res
          .set('Cache-Control', 'no-store')
          .send(
            '<meta name="viewport" content="width=device-width"><h2>KushLov SMS login test</h2><form method="post"><label>Six-digit code <input autofocus required name="code" inputmode="numeric" pattern="[0-9]{6}"></label><button>Verify</button></form>',
          ),
      );
      app.post('/' + key, express.urlencoded({ extended: false }), async (req, res) => {
        if (req.headers.origin !== base) return res.sendStatus(403);
        try {
          const session = await post('/sms/verify', { phone: live, code: req.body.code }, 200);
          const me = await real(base + '/me', {
            headers: { authorization: 'Bearer ' + session.accessToken },
          });
          assert.equal(me.status, 200);
          res.send(
            'Verified. KushLov login and authenticated profile check passed. You may close this tab.',
          );
          clearTimeout(timer);
          resolve();
        } catch {
          res.status(400).send('Verification failed. Go back and retry before the code expires.');
        }
      });
    });
    return;
  }
  const { hashPassword } = require('../src/utils/password.ts');
  const email = 'sms@example.com',
    password = 'Password123!';
  await User.create({
    username: 'smstest',
    displayName: 'SMS Test',
    email,
    password: await hashPassword(password),
  });
  const { accessToken } = await post('/login', { email, password }, 200);
  let emailCode;
  t.mock.method(require('nodemailer'), 'createTransport', () => ({
    async sendMail(message) {
      assert.equal(message.to, email);
      emailCode = message.text.match(/\d{6}/)[0];
    },
  }));
  await post('/email-otp/request', { email: email.toUpperCase() }, 200);
  assert.ok(emailCode);
  await post('/email-otp/request', { email }, 429);
  await post('/email-otp/verify', { email, code: '000000' }, 400);
  const emailSession = await post('/email-otp/verify', { email, code: emailCode }, 200);
  assert.ok(emailSession.accessToken);
  await post('/email-otp/verify', { email, code: emailCode }, 400);
  await post('/sms/link/request', { phone }, 200, accessToken);
  await post('/sms/link/verify', { phone, code }, 200, accessToken);
  await mongoose.connection
    .collection('smschallenges')
    .updateOne({ _id: '+91' + phone }, { $set: { next: new Date(0) } });
  await post('/sms/request', { phone }, 200);
  await post('/sms/request', { phone }, 429);
  await post('/sms/verify', { phone, code: '000000' }, 400);
  const session = await post('/sms/verify', { phone, code }, 200);
  assert.equal(session.user.email, email);
  assert.ok(session.refreshToken);
  const me = await real('http://127.0.0.1:' + server.address().port + '/me', {
    headers: { authorization: 'Bearer ' + session.accessToken },
  });
  assert.equal(me.status, 200);
  await post('/sms/verify', { phone, code }, 400);
  const fresh = '9000000001';
  await post('/sms/request', { phone: fresh }, 200);
  const signup = await post('/sms/verify', { phone: fresh, code }, 200);
  assert.equal(signup.user.authProvider, 'sms');
  await t.test('personal and live events are isolated and focus expires on blur', async () => {
    const { LiveParticipant } = require('../src/models/index.ts');
    const liveId = String(new mongoose.Types.ObjectId());
    await LiveParticipant.create({ liveStream: liveId, user: session.user.id });
    await post('/events/poll', {}, 401);
    const { cursor: since } = await post('/events/poll', {}, 200, accessToken);
    await post('/test-events', { liveId }, 200, accessToken);
    const room = { since, liveId };
    const other = await post(
      '/events/poll',
      { ...room, user: session.user.id },
      200,
      signup.accessToken,
    );
    assert.deepEqual(other.events, []);
    const own = await post(
      '/events/poll',
      { ...room, focus: liveId, tab: liveId },
      200,
      accessToken,
    );
    assert.deepEqual(
      own.events.map((e) => e.event),
      ['message:new', 'live:gift'],
    );
    assert.equal(await webChatFocused(session.user.id, liveId), true);
    await post('/events/poll', { tab: liveId, focus: null }, 200, accessToken);
    assert.equal(await webChatFocused(session.user.id, liveId), false);
  });
  const collection = mongoose.connection.collection('smschallenges');
  await collection.updateOne({ _id: '+91' + phone }, { $set: { next: new Date(0) } });
  await post('/sms/request', { phone }, 200);
  await collection.updateOne({ _id: '+91' + phone }, { $set: { expires: new Date(0) } });
  await post('/sms/verify', { phone, code }, 400);
});
