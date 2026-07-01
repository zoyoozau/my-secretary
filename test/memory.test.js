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

test('creates and incrementally updates a structured community project brief', async () => {
  const redis = new FakeRedis();
  const firstService = createMemoryService({ store: new UpstashMemoryStore(redis) });

  const created = await firstService.upsertCommunityProject({
    name: 'ครัวพื้นบ้านเพื่อเด็ก',
    area: 'ตำบลตัวอย่าง จังหวัดสงขลา',
    targetGroup: 'เด็กอายุ 7-12 ปี จำนวน 30 คน',
    localAssets: 'ปลาและผักพื้นบ้าน',
    budget: 'ไม่เกิน 50,000 บาท'
  });
  assert.equal(created.created, true);
  assert.ok(created.missingFields.includes('deadline'));
  assert.ok(created.missingFieldLabels.includes('กำหนดส่ง'));

  const updated = await firstService.upsertCommunityProject({
    name: 'ครัวพื้นบ้านเพื่อเด็ก',
    problem: 'เด็กยังไม่คุ้นเคยกับอาหารพื้นบ้าน',
    indicators: 'เด็กอย่างน้อย 24 คนทำเมนูพื้นบ้านได้ 1 เมนู',
    budget: '   '
  });
  assert.equal(updated.created, false);
  assert.equal(updated.project.area, 'ตำบลตัวอย่าง จังหวัดสงขลา');
  assert.equal(updated.project.problem, 'เด็กยังไม่คุ้นเคยกับอาหารพื้นบ้าน');
  assert.equal(updated.project.budget, 'ไม่เกิน 50,000 บาท');

  const afterRestart = createMemoryService({ store: new UpstashMemoryStore(redis) });
  const projects = await afterRestart.listCommunityProjects('ครัวพื้นบ้าน');
  assert.equal(projects.length, 1);
  assert.equal(projects[0].localAssets, 'ปลาและผักพื้นบ้าน');
  assert.match(await afterRestart.getMemoryContext('ครัวพื้นบ้าน'), /Project Brief งานชุมชน/);
  assert.match(await afterRestart.getMemoryContext('ครัวพื้นบ้าน'), /ยังขาด:.*กำหนดส่ง/);
});

test('loads version 1 memory before adding community project data', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-memory-'));
  const filePath = path.join(directory, 'memory.json');
  fs.writeFileSync(filePath, JSON.stringify({
    version: 1,
    facts: [{
      id: 'legacy-fact',
      category: 'community',
      fact: 'ชุมชนมีวัตถุดิบหลักเป็นปลา',
      updatedAt: '2026-06-30T00:00:00.000Z'
    }]
  }), { mode: 0o600 });
  const service = createMemoryService({ store: new FileMemoryStore(filePath) });
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  await service.upsertCommunityProject({ name: 'ต่อยอดปลาในชุมชน', area: 'สงขลา' });

  assert.equal((await service.listMemories('ปลา')).length, 1);
  assert.equal((await service.listCommunityProjects()).length, 1);
});

test('refuses credentials inside a community project brief', async () => {
  const service = createMemoryService({
    store: new UpstashMemoryStore(new FakeRedis())
  });

  await assert.rejects(
    service.upsertCommunityProject({ name: 'โครงการชุมชน', budget: 'access token abc123' }),
    /Refusing to store credentials/
  );
});
