const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const {
  RuntimeStateStore,
  UpstashRuntimeStateStore,
  retryKeyFor
} = require('../lib/runtime-state');
const { FakeRedis } = require('../test-support/fake-redis');

test('persists pending calendar confirmations across file store instances', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-state-'));
  const filePath = path.join(directory, 'state.json');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const firstStore = new RuntimeStateStore(filePath);
  const id = await firstStore.storePendingCalendarCreate({ summary: 'ประชุมชุมชน' });
  const secondStore = new RuntimeStateStore(filePath);

  assert.deepEqual(await secondStore.takePendingCalendarCreate(id), { summary: 'ประชุมชุมชน' });
  assert.equal(await firstStore.takePendingCalendarCreate(id), null);
});

test('persists delivery status and derives a stable LINE retry key', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-state-'));
  const filePath = path.join(directory, 'state.json');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const deliveryKey = 'summary:2026-06-30';
  const firstStore = new RuntimeStateStore(filePath);
  const prepared = await firstStore.prepareDelivery(deliveryKey);
  assert.equal(prepared.alreadySent, false);
  assert.equal(prepared.retryKey, retryKeyFor(deliveryKey));
  assert.match(prepared.retryKey, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  await firstStore.markDeliverySent(deliveryKey);
  const afterRestart = await new RuntimeStateStore(filePath).prepareDelivery(deliveryKey);
  assert.equal(afterRestart.alreadySent, true);
  assert.equal(afterRestart.retryKey, prepared.retryKey);
});

test('Upstash atomically consumes confirmations and deduplicates deliveries', async () => {
  const redis = new FakeRedis();
  const firstStore = new UpstashRuntimeStateStore(redis);
  const id = await firstStore.storePendingCalendarCreate({ summary: 'ประชุมชุมชน' });
  const afterRestart = new UpstashRuntimeStateStore(redis);

  assert.deepEqual(await afterRestart.takePendingCalendarCreate(id), { summary: 'ประชุมชุมชน' });
  assert.equal(await afterRestart.takePendingCalendarCreate(id), null);

  const deliveryKey = 'calendar:15min:event-1:2026-06-30T12:00:00+07:00';
  assert.equal((await firstStore.prepareDelivery(deliveryKey)).alreadySent, false);
  await firstStore.markDeliverySent(deliveryKey);
  assert.equal((await afterRestart.prepareDelivery(deliveryKey)).alreadySent, true);
});

test('persists LINE notification subscribers across file store instances', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-state-'));
  const filePath = path.join(directory, 'state.json');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const firstStore = new RuntimeStateStore(filePath);
  assert.equal(await firstStore.addLineSubscriber('line-b'), true);
  assert.equal(await firstStore.addLineSubscriber('line-a'), true);
  assert.equal(await firstStore.addLineSubscriber('line-b'), false);

  const afterRestart = new RuntimeStateStore(filePath);
  assert.deepEqual(await afterRestart.listLineSubscribers(), ['line-a', 'line-b']);
  assert.equal(await afterRestart.removeLineSubscriber('line-a'), true);
  assert.deepEqual(await firstStore.listLineSubscribers(), ['line-b']);
});

test('persists LINE notification subscribers through Upstash', async () => {
  const redis = new FakeRedis();
  const firstStore = new UpstashRuntimeStateStore(redis);
  const afterRestart = new UpstashRuntimeStateStore(redis);

  assert.equal(await firstStore.addLineSubscriber('line-a'), true);
  assert.equal(await afterRestart.addLineSubscriber('line-b'), true);
  assert.deepEqual(await firstStore.listLineSubscribers(), ['line-a', 'line-b']);
  assert.equal(await afterRestart.removeLineSubscriber('line-a'), true);
  assert.deepEqual(await firstStore.listLineSubscribers(), ['line-b']);
});
