const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const {
  FileMemoryStore,
  UpstashMemoryStore,
  createMemoryService
} = require('../lib/memory');
const { FakeRedis } = require('../test-support/fake-redis');

test('stores, deduplicates, searches and forgets a taught fact in a local file', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-memory-'));
  const service = createMemoryService({
    store: new FileMemoryStore(path.join(directory, 'memory.json'))
  });
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const first = await service.rememberFact('เจ้านายชอบสรุปงานแบบสั้น', 'preference');
  const duplicate = await service.rememberFact('เจ้านายชอบสรุปงานแบบสั้น', 'workflow');

  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  assert.equal((await service.listMemories()).length, 1);
  assert.match(await service.getMemoryContext('สรุปงาน'), /เจ้านายชอบสรุปงานแบบสั้น/);

  const removed = await service.forgetMemory(first.fact.id);
  assert.equal(removed.length, 1);
  assert.equal((await service.listMemories()).length, 0);
});

test('refuses to store authentication secrets', async () => {
  const service = createMemoryService({
    store: new UpstashMemoryStore(new FakeRedis())
  });
  await assert.rejects(
    service.rememberFact('API key คือ abc123', 'general'),
    /Refusing to store credentials/
  );
});

test('startup storage check rejects a corrupt memory file', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-memory-'));
  const filePath = path.join(directory, 'memory.json');
  fs.writeFileSync(filePath, '{invalid-json', { mode: 0o600 });
  const service = createMemoryService({ store: new FileMemoryStore(filePath) });
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  await assert.rejects(service.ensureMemoryStorageReady(), /Memory file is unreadable/);
});

test('persists taught memory through the Upstash backend', async () => {
  const redis = new FakeRedis();
  const firstService = createMemoryService({ store: new UpstashMemoryStore(redis) });
  await firstService.ensureMemoryStorageReady();
  await firstService.rememberFact('สำนักงานปกติอยู่ที่สงขลา', 'profile');

  const afterRestart = createMemoryService({ store: new UpstashMemoryStore(redis) });
  assert.match(await afterRestart.getMemoryContext('สำนักงาน'), /สำนักงานปกติอยู่ที่สงขลา/);
});
