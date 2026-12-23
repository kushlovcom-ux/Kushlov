import process from 'node:process';
import crypto from 'node:crypto';
import console from 'node:console';
import {setTimeout,clearTimeout} from 'node:timers';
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
    ['--replSet', 'authTest', '--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', '27835'],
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
  if (!live) process.env.RESEND_API_KEY = '';
  const router = require('../src/modules/auth/auth.routes.ts').default;
  const { User } = require('../src/models/index.ts');
  const bootstrap = new mongoose.mongo.MongoClient(
    process.env.MONGODB_URI + '?directConnection=true',
  );
  await bootstrap.connect();
  await bootstrap.db('admin').command({
    replSetInitiate: { _id: 'authTest', members: [{ _id: 0, host: '127.0.0.1:27835' }] },
  });
  await bootstrap.close();
  await mongoose.connect(process.env.MONGODB_URI + '?replicaSet=authTest');
  const { Wallet, Profile, Gift, DiamondTransaction } = require('../src/models/index.ts');
  const fields = {
    displayName: 'Lovely',
    country: 'India',
    gender: 'female',
    dob: '1995-01-01',
    terms: 'yes',
  };
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json(), router);
  app.use('/users', require('../src/modules/users/users.routes.ts').default);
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
  app.use((e, req, res, _next) => res.status(e.statusCode || 500).json({ message: e.message }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const real = globalThis.fetch;
  let code;
  const mobileCodes = new Map();
  if (!live)
    t.mock.method(globalThis, 'fetch', async (url) => {
      assert.equal(url.hostname, 'sms.invalid');
      code = url.searchParams.get('message').split(' ')[1];
      mobileCodes.set(url.searchParams.get('mobile'), code);
      return new globalThis.Response('Sent,Success,123');
    });
  const phone = '9000000000';
  async function post(path, body, status, token, ip) {
    const r = await real('http://127.0.0.1:' + server.address().port + path + '?flow=2', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for':
          ip ||
          (path.startsWith('/email-otp')
            ? '192.0.2.3'
            : body.phone === '9000000001'
              ? '192.0.2.2'
              : '192.0.2.1'),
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
          const draft = await post('/sms/verify', { phone: live, code: req.body.code }, 200);
          const session = await post('/register', { ...fields, ticket: draft.ticket }, 200);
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
  const original = await User.create({
    username: 'smstest',
    displayName: 'SMS Test',
    email,
    password: await hashPassword(password),
  });
  await Wallet.create({ user: original.id, diamonds: 6600 });
  await Gift.create({
    name: 'Test',
    imageUrl: 'test',
    diamondCost: 25,
    goldValue: 0,
    isWelcomeGift: true,
  });
  const saved = await Wallet.findOne({ user: original.id }).lean();
  const incomplete = await post('/login', { email, password }, 200);
  assert.equal(incomplete.status, 'PROFILE_COMPLETION_REQUIRED');
  assert.ok(!incomplete.accessToken);
  const { accessToken, user } = await post(
    '/register',
    { ...fields, ticket: incomplete.ticket },
    200,
  );
  assert.ok(accessToken);
  assert.equal(user.id, original.id);
  assert.equal(user.displayName, original.displayName);
  assert.equal(user.username, original.username);
  assert.equal(await DiamondTransaction.countDocuments(), 0);
  assert.deepEqual(await Wallet.findOne({ user: original.id }).lean(), saved);
  assert.equal((await post('/login', { email, password }, 200)).user.id, user.id);
  let emailCode;
  t.mock.method(require('nodemailer'), 'createTransport', () => ({
    async sendMail(message) {
      if (!message.text.includes('login code')) return;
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
  await post('/sms/request', { phone }, 200);
  const pending = await post('/sms/verify', { phone, code }, 200);
  assert.equal(pending.status, 'REGISTRATION_REQUIRED');
  assert.equal(await User.countDocuments(), 1);
  await mongoose.connection
    .collection('smschallenges')
    .updateOne({ _id: 'email:' + email }, { $set: { next: new Date(0) } });
  const link = { ticket: pending.ticket, email, mode: 'link' };
  await post('/enroll/contact', { ...link, step: 'request' }, 200);
  const linked = await post('/enroll/contact', { ...link, step: 'verify', code: emailCode }, 200);
  assert.equal(linked.user.id, original.id);
  assert.deepEqual(await Wallet.findOne({ user: original.id }).lean(), saved);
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
  const draft = await post('/sms/verify', { phone: fresh, code }, 200);
  assert.equal(await Wallet.countDocuments(), 1);
  const signup = await post('/register', { ...fields, ticket: draft.ticket }, 200);
  await post('/register', { ...fields, ticket: draft.ticket }, 400);
  assert.equal(await Wallet.countDocuments(), 2);
  assert.equal(await Profile.countDocuments(), 2);
  assert.equal(signup.user.email, '');
  assert.equal((await Wallet.findOne({ user: signup.user.id })).diamonds, 25);
  assert.equal(await DiamondTransaction.countDocuments(), 1);
  assert.equal((await Profile.findOne({ user: signup.user.id })).dob, undefined);
  assert.equal((await User.findById(original.id)).toPublic().email, '');
  const account = await real('http://127.0.0.1:' + server.address().port + '/account', {
    headers: { authorization: 'Bearer ' + linked.accessToken },
  });
  const info = (await account.json()).data;
  assert.equal(info.phone, '+91 •••••• 0000');
  assert.equal(info.dob, fields.dob);

  assert.equal(signup.user.authProvider, 'sms');
  await t.test('personal and live events are isolated and focus expires on blur', async () => {
    const { LiveParticipant } = require('../src/models/index.ts');
    const liveId = String(new mongoose.Types.ObjectId());
    await LiveParticipant.create({ liveStream: liveId, user: session.user.id });
    await post('/events/poll', {}, 401);
    const { cursor: since } = await post('/events/poll', {}, 200, linked.accessToken);
    await post('/test-events', { liveId }, 200, linked.accessToken);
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
      linked.accessToken,
    );
    assert.deepEqual(
      own.events.map((e) => e.event),
      ['message:new', 'live:gift'],
    );
    assert.equal(await webChatFocused(session.user.id, liveId), true);
    await post('/events/poll', { tab: liveId, focus: null }, 200, linked.accessToken);
    assert.equal(await webChatFocused(session.user.id, liveId), false);
  });
  const collection = mongoose.connection.collection('smschallenges');
  await collection.updateOne({ _id: '+91' + phone }, { $set: { next: new Date(0) } });
  await post('/sms/request', { phone }, 200);
  await collection.updateOne({ _id: '+91' + phone }, { $set: { expires: new Date(0) } });
  await post('/sms/verify', { phone, code }, 400);
  await t.test('account changes require both codes and preserve wallet history', async () => {
    const ip = '192.0.2.4';
    const request = { action: 'phone', via: 'phone', phone: '9000000003' };
    await collection.updateOne({ _id: '+91' + phone }, { $set: { next: new Date(0) } });
    await post('/account/change', { ...request, step: 'request' }, 200, linked.accessToken, ip);
    const confirm = {
      ...request,
      step: 'verify',
      currentCode: mobileCodes.get('+91' + phone),
      code: mobileCodes.get('+91' + request.phone),
    };
    await post(
      '/account/change',
      { ...confirm, currentCode: '000000' },
      400,
      linked.accessToken,
      ip,
    );
    assert.equal(
      (await User.findById(original.id).select('+verifiedPhone')).verifiedPhone,
      '+91' + phone,
    );
    await post('/account/change', confirm, 200, linked.accessToken, ip);
    assert.equal(
      (await User.findById(original.id).select('+verifiedPhone')).verifiedPhone,
      '+91' + request.phone,
    );
    assert.deepEqual(await Wallet.findOne({ user: original.id }).lean(), saved);
    await post('/events/poll', {}, 401, linked.accessToken, ip);
  });
  await t.test(
    'email enrollment rolls back a failed reward and consumes a ticket only once',
    async () => {
      const ip = '192.0.2.5',
        address = 'fresh@example.com';
      await post('/email-otp/request', { email: address }, 200, null, ip);
      const draft = await post(
        '/email-otp/verify',
        { email: address, code: emailCode },
        200,
        null,
        ip,
      );
      assert.equal(draft.status, 'REGISTRATION_REQUIRED');
      const form = { ...fields, ticket: draft.ticket };
      const fail = t.mock.method(DiamondTransaction, 'create', async () => {
        throw Error('test transaction failure');
      });
      await post('/register', form, 500, null, ip);
      fail.mock.restore();
      assert.equal(await User.countDocuments({ email: address }), 0);
      assert.equal(await Wallet.countDocuments(), 2);
      assert.equal(await DiamondTransaction.countDocuments(), 1);
      const results = await Promise.all(
        [1, 2].map(() =>
          real('http://127.0.0.1:' + server.address().port + '/register?flow=2', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
            body: JSON.stringify(form),
          }),
        ),
      );
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
      assert.equal(await User.countDocuments({ email: address }), 1);
      assert.equal(await Wallet.countDocuments(), 3);
      assert.equal(await DiamondTransaction.countDocuments(), 2);
    },
  );
  await t.test('age boundary, invalid dates and mandatory consent', () => {
    const { ageAt, registerSchema } = require('../src/modules/auth/auth.validation.ts');
    assert.equal(ageAt(new Date('2000-02-10'), new Date('2018-02-09')), 17);
    assert.equal(ageAt(new Date('2000-02-10'), new Date('2018-02-10')), 18);
    for (const invalid of [
      { terms: undefined },
      { dob: '2020-02-30' },
      { dob: '2016-12-25' },
      { gender: undefined },
      { ticket: undefined },
    ])
      assert.equal(
        registerSchema.safeParse({ ...fields, ticket: pending.ticket, ...invalid }).success,
        false,
      );
  });

  await t.test(
    'Google enrollment uses the verified UID, preserves the profile and never accepts a client role',
    async () => {
      const { pending } = require('../src/modules/auth/enrollment.ts');
      const google = await pending({
        uid: 'google-test',
        email: 'test-google@example.com',
        name: 'Test Google',
        picture: 'https://example.com/image',
      });
      assert.equal(google.displayName, 'Test Google');
      const session = await post(
        '/register',
        {
          ...fields,
          ticket: google.ticket,
          accountType: 'host',
          email: 'ignored@example.com',
          role: 'admin',
          usePicture: 'yes',
        },
        200,
        null,
        '192.0.2.6',
      );
      const u = await User.findById(session.user.id);
      assert.equal(u.role, 'user');
      assert.equal(u.email, 'test-google@example.com');
      assert.equal(u.firebaseUid, 'google-test');
      assert.equal(u.avatarUrl, 'https://example.com/image');
      assert.equal(
        (await post('/refresh', { refreshToken: session.refreshToken }, 200)).user,
        undefined,
      );
      await User.updateOne({ _id: u.id }, { $set: { status: 'banned' } });
      await post('/refresh', { refreshToken: session.refreshToken }, 403);
    },
  );
  await t.test(
    'expired and cancelled verification cannot create accounts, old clients get an update prompt',
    async () => {
      const { pending } = require('../src/modules/auth/enrollment.ts');
      const cancelled = await pending({ phone: '+919999999998' });
      await post('/enroll/cancel', { ticket: cancelled.ticket }, 200);
      await post('/register', { ...fields, ticket: cancelled.ticket }, 400, null, '192.0.2.7');
      const draft = await pending({ phone: '+919999999999' });
      await mongoose.connection
        .collection('enrollments')
        .updateOne({ phone: '+919999999999' }, { $set: { expires: new Date(0) } });
      await post('/register', { ...fields, ticket: draft.ticket }, 400, null, '192.0.2.7');
      const legacy = await real('http://127.0.0.1:' + server.address().port + '/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(fields),
      });
      assert.equal(legacy.status, 426);
      assert.equal(await User.countDocuments(), 4);
    },
  );
  await t.test('read-only audit counts users and finds no duplicate wallets', async () => {
    const { auditAuth } = require('../src/scripts/audit-auth.ts');
    const audit = await auditAuth(mongoose.connection.db);
    assert.equal(audit.counts.accounts, 4);
    assert.equal(audit.counts.multipleWallets, 0);
    assert.equal(audit.counts.withoutWallet, 0);
    assert.equal(audit.duplicates.verifiedPhone, 0);
    assert.equal(audit.transactionTopology, true);
    assert.deepEqual(await Wallet.findOne({ user: original.id }).lean(), saved);
  });

  await t.test('profile editing preserves sensitive data and wallet', async () => {
    const path = 'http://127.0.0.1:' + server.address().port + '/users/me';
    const response = await real(path, {
      method: 'PATCH',
      headers: {
        authorization: 'Bearer ' + signup.accessToken,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        username: 'new_name',
        gender: 'other',
        bio: 'My bio',
        city: 'Delhi',
        state: 'Delhi',
        verifiedPhone: '+919999999999',
        email: 'ignored@example.com',
        role: 'admin',
        dob: '2000-01-01',
      }),
    });
    assert.equal(response.status, 200);
    const account = await User.findById(signup.user.id).select('+verifiedPhone');
    assert.equal(account.username, 'new_name');
    assert.equal(account.verifiedPhone, '+91' + fresh);
    assert.equal(account.role, 'user');
    const p = await Profile.findOne({ user: account.id }).select('+dob');
    assert.equal(p.dob.toISOString().slice(0, 10), fields.dob);
    assert.equal(p.state, 'Delhi');
    assert.equal((await Wallet.findOne({ user: account.id })).diamonds, 25);
  });
});
