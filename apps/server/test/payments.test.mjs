import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import mongoose from 'mongoose';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_SECRET: 'test-access-only',
  JWT_REFRESH_SECRET: 'test-refresh-only',
  MONGODB_URI: 'mongodb://127.0.0.1/payments_test',
  PAYMENT_PROVIDER: 'razorpay',
  RAZORPAY_MODE: 'test',
  RAZORPAY_KEY_ID: ' rzp_test_local\r\n',
  RAZORPAY_KEY_SECRET: 'fixture',
  RAZORPAY_WEBHOOK_SECRET: 'hook',
});
const { getPaymentProvider } = await import('../src/services/payment/index.ts');
const { Payment, Wallet, DiamondTransaction } = await import('../src/models/index.ts');
const { verifyPayment, webhook, refundPayment } =
  await import('../src/modules/payments/payments.controller.ts');
const provider = getPaymentProvider();
const sign = (data, key) => createHmac('sha256', key).update(data).digest('hex');
const entity = {
  id: 'pay_123',
  order_id: 'order_123',
  amount: 19900,
  currency: 'INR',
  status: 'captured',
  captured: true,
};
provider.client.payments.fetch = async () => entity;
const body = {
  razorpay_payment_id: entity.id,
  razorpay_order_id: entity.order_id,
  razorpay_signature: sign('order_123|pay_123', 'fixture'),
};

test('explicit test and live mode, signed order and raw webhook verification', async () => {
  const { env } = await import('../src/config/env.ts');
  const { RazorpayPaymentProvider } = await import('../src/services/payment/razorpay.provider.ts');
  const key = env.RAZORPAY_KEY_ID;
  assert.equal(key, 'rzp_test_local');
  try {
    env.RAZORPAY_KEY_ID = 'rzp_live_fixture';
    assert.throws(() => new RazorpayPaymentProvider());
    env.RAZORPAY_MODE = 'live';
    assert.doesNotThrow(() => new RazorpayPaymentProvider());
    env.RAZORPAY_KEY_ID = key;
    assert.throws(() => new RazorpayPaymentProvider());
  } finally {
    env.RAZORPAY_KEY_ID = key;
    env.RAZORPAY_MODE = 'test';
  }
  const probe = new RazorpayPaymentProvider();
  let checks = 0;
  probe.client.orders.all = async ({ receipt }) => {
    assert.match(receipt, /^kushlov-check-/);
    checks++;
    return {items: []};
  };
  assert.deepEqual(await Promise.all([probe.checkCredentials(), probe.checkCredentials()]), [true,true]);
  assert.equal(checks,1);
  const rejected = new RazorpayPaymentProvider();
  rejected.client.orders.all = async () => { throw Error('unauthorized'); };
  assert.equal(await rejected.checkCredentials(),false);
  provider.client.orders.create = async (data) => {
    assert.equal(data.notes.project, 'kushlov');
    assert.equal(data.amount, 19900);
    return { id: entity.order_id };
  };
  const charge = await provider.createCharge({
    amount: 199,
    currency: 'INR',
    paymentId: 'test',
    metadata: { project: 'klpro' },
    userId: 'u',
    description: 'test',
  });
  assert.equal(charge.amount, 199);
  assert.equal(await provider.handleWebhook(Buffer.from('{}'), 'x'.repeat(64)), null);
  assert.equal(
    (
      await provider.verify('other', {
        razorpayOrderId: entity.order_id,
        razorpayPaymentId: entity.id,
        razorpaySignature: body.razorpay_signature,
      })
    ).status,
    'failed',
  );
});

test(
  'rollback, replay, failed attempts, capture checks, concurrent settlement and refunds',
  { timeout: 60000 },
  async (t) => {
    const socket = createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    const port = socket.address().port;
    socket.close();
    const dir = await mkdtemp(join(tmpdir(), 'kl-razorpay-'));
    const child = spawn(
      process.env.MONGOD || 'mongod',
      [
        '--dbpath',
        dir,
        '--port',
        String(port),
        '--bind_ip',
        '127.0.0.1',
        '--replSet',
        'test',
        '--logpath',
        join(dir, 'mongo.log'),
      ],
      { windowsHide: true },
    );
    t.after(async () => {
      await mongoose.disconnect();
      if (child.pid && child.exitCode === null) {
        const done = once(child, 'exit');
        child.kill();
        await done;
      }
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    });
    await once(child, 'spawn');
    const uri = 'mongodb://127.0.0.1:' + port + '/payments_test';
    const client = await mongoose.mongo.MongoClient.connect(uri + '?directConnection=true', {
      serverSelectionTimeoutMS: 12000,
    });
    try {
      await client.db('admin').command({
        replSetInitiate: { _id: 'test', members: [{ _id: 0, host: '127.0.0.1:' + port }] },
      });
    } finally {
      await client.close();
    }
    await mongoose.connect(uri + '?replicaSet=test');
    await Promise.all([Payment.init(), Wallet.init(), DiamondTransaction.init()]);
    const user = new mongoose.Types.ObjectId();
    const order = await Payment.create({
      user,
      provider: 'razorpay',
      providerRef: entity.order_id,
      amount: 199,
      currency: 'INR',
      diamonds: 100,
      status: 'pending',
    });
    const req = { params: { paymentId: order.id }, user: { id: String(user) }, body };
    const res = {
      status(code) {
        this.code = code;
        return this;
      },
      json(value) {
        return value;
      },
    };
    const invoke = (handler, request = req) =>
      handler(request, res, (err) => {
        throw err;
      });
    const send = (event, extra = {}) => {
      const raw = Buffer.from(
        JSON.stringify({ event, payload: { payment: { entity }, ...extra } }),
      );
      res.code = 200;
      return invoke(webhook, { body: raw, get: () => sign(raw, 'hook') });
    };
    await assert.rejects(
      invoke(verifyPayment, { ...req, body: { ...body, razorpay_signature: 'bad' } }),
    );
    const { env } = await import('../src/config/env.ts');
    env.RAZORPAY_MODE = 'live';
    try {
      await assert.rejects(invoke(verifyPayment), /Payment not found/);
      await send('payment.failed');
      assert.equal((await Payment.findById(order.id)).status, 'pending');
    } finally {
      env.RAZORPAY_MODE = 'test';
    }
    const foreign = { ...entity, notes: { project: 'KLPro' } };
    const unknown = { ...entity, id: 'pay_foreign', order_id: 'order_foreign' };
    const fetch = t.mock.method(provider.client.payments, 'fetch', async () => {
      throw Error('foreign payment should never be fetched');
    });
    const fetchPayments = t.mock.method(provider.client.orders, 'fetchPayments', async () => {
      throw Error('foreign order should never be fetched');
    });
    for (const [name, payload] of [
      ['payment.captured', { payment: { entity: foreign } }],
      [
        'payment.failed',
        { order: { entity: { id: entity.order_id, notes: { project: 'klpro' } } } },
      ],
      ['payment.captured', { payment: { entity: unknown } }],
      ['order.paid', { payment: undefined, order: { entity: { id: 'order_foreign' } } }],
      [
        'refund.processed',
        {
          payment: undefined,
          refund: { entity: { id: 'rf_other', payment_id: 'pay_foreign', amount: 19900 } },
        },
      ],
    ]) {
      assert.deepEqual(await send(name, payload), { received: true });
      assert.equal(res.code, 200);
    }
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(fetchPayments.mock.callCount(), 0);
    fetch.mock.restore();
    fetchPayments.mock.restore();
    assert.equal((await Payment.findById(order.id)).status, 'pending');
    assert.equal(await DiamondTransaction.countDocuments(), 0);
    await send('payment.captured', {
      payment: { entity: { ...unknown, notes: { project: 'kushlov' } } },
    });
    assert.equal(res.code, 503);
    const forged = Buffer.from(
      JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: foreign } } }),
    );
    await invoke(webhook, { body: forged, get: () => sign(forged, 'wrong') });
    assert.equal(res.code, 400);
    entity.captured = false;
    await assert.rejects(invoke(verifyPayment));
    entity.captured = true;
    entity.amount = 100;
    await assert.rejects(invoke(verifyPayment));
    entity.amount = 19900;
    entity.currency = 'USD';
    await assert.rejects(send('payment.captured'));
    entity.currency = 'INR';
    const fail = t.mock.method(DiamondTransaction, 'create', async () => {
      throw Error('ledger offline');
    });
    await assert.rejects(invoke(verifyPayment), /ledger offline/);
    fail.mock.restore();
    assert.equal(await Wallet.countDocuments(), 0);
    assert.equal((await Payment.findById(order.id)).status, 'pending');
    await send('payment.failed');
    provider.client.orders.fetchPayments = async () => ({ items: [entity] });
    await Promise.all([
      invoke(verifyPayment),
      send('payment.captured'),
      send('order.paid', {
        payment: undefined,
        order: { entity: { id: entity.order_id, notes: { project: 'kushlov' } } },
      }),
    ]);
    await send('payment.failed');
    assert.equal((await Payment.findById(order.id)).status, 'succeeded');
    assert.equal((await Wallet.findOne({ user })).diamonds, 100);
    assert.equal(await DiamondTransaction.countDocuments(), 1);
    provider.client.payments.refund = async () => ({ id: 'rf1', status: 'pending', amount: 19900 });
    await invoke(refundPayment);
    await assert.rejects(invoke(refundPayment));
    const refund = (id) => ({ refund: { entity: { id, amount: 19900, payment_id: entity.id } } });
    await send('refund.failed', {
      payment: undefined,
      refund: {
        entity: { id: 'rf1', payment_id: entity.id, amount: 19900, notes: { project: 'klpro' } },
      },
    });
    assert.equal(res.code, 200);
    assert.equal((await Wallet.findOne({ user })).diamonds, 0);
    await send('refund.failed', { payment: undefined, ...refund('rf1') });
    assert.equal((await Wallet.findOne({ user })).diamonds, 100);
    await send('refund.failed', refund('rf1'));
    assert.equal((await Wallet.findOne({ user })).diamonds, 100);
    provider.client.payments.refund = async () => ({ id: 'rf2', status: 'pending', amount: 19900 });
    await invoke(refundPayment);
    await send('refund.processed', refund('rf2'));
    await send('refund.processed', refund('rf2'));
    await send('payment.captured');
    assert.equal((await Wallet.findOne({ user })).diamonds, 0);
    assert.equal((await Payment.findById(order.id)).status, 'refunded');
  },
);

test('browser and native checkout use paise in test and live modes', async () => {
  const { openRazorpayCheckout } = await import('../../web/src/lib/razorpay.ts');
  const options = {
    key: 'rzp_test_fixture',
    amount: 199,
    currency: 'INR',
    orderId: entity.order_id,
  };
  globalThis.window = {
    Razorpay: class {
      constructor(data) {
        assert.equal(data.amount, 19900);
        assert.equal(data.order_id, entity.order_id);
        this.open = () => data.handler(body);
      }
    },
  };
  try {
    assert.deepEqual(await openRazorpayCheckout(options), body);
    assert.deepEqual(await openRazorpayCheckout({ ...options, key: 'rzp_live_fixture' }), body);
    await assert.rejects(openRazorpayCheckout({ ...options, key: 'invalid' }));
  } finally {
    delete globalThis.window;
  }

  const { readFile } = await import('node:fs/promises');
  const ts = await import('typescript');
  const { runInNewContext } = await import('node:vm');
  async function loadNative(file, modules) {
    const code = await readFile(
      new URL('../../mobile/src/services/' + file + '.ts', import.meta.url),
      'utf8',
    );
    const exports = {};
    runInNewContext(
      ts.transpileModule(code, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText,
      { exports, require: (name) => modules[name] },
    );
    return exports;
  }
  const native = await loadNative('razorpay', {
    'react-native': { Platform: { OS: 'android' } },
    'react-native-razorpay': {
      default: {
        open: async (data) => {
          assert.equal(data.amount, 19900);
          assert.equal(data.order_id, entity.order_id);
          return body;
        },
      },
    },
  });
  assert.equal(
    await native.openCheckout({ ...options, order_id: entity.order_id, key: 'rzp_live_fixture' }),
    body,
  );
  const mobile = await loadNative('buyDiamonds', {
    './razorpay': native,
    '@/api/payments': {
      paymentsApi: {
        purchase: async () => ({
          ...options,
          keyId: options.key,
          provider: 'razorpay',
          paymentId: 'local-id',
        }),
        verify: async (id, response) => {
          assert.equal(id, 'local-id');
          assert.equal(response, body);
          return 'verified';
        },
      },
    },
  });
  await assert.rejects(mobile.buyDiamonds('pack', {}, 'rzp_live_fixture'), /Checkout changed/);
  assert.equal(await mobile.buyDiamonds('pack', {}, options.key), 'verified');
  await assert.rejects(native.openCheckout({ ...options, key: options.key, amount: 0 }));
});
