const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Redis } = require('@upstash/redis');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_MEMORY_PATH = path.join(PROJECT_ROOT, 'data', 'memory.json');
const DEFAULT_REDIS_KEY = 'secretary-bot:memory:v1';
const MAX_FACT_LENGTH = 500;
const DEFAULT_LIMIT = 12;

function getMemoryFilePath(env = process.env) {
  return env.MEMORY_FILE_PATH || DEFAULT_MEMORY_PATH;
}

function createEmptyMemory() {
  return { version: 1, facts: [] };
}

function normalizeMemory(parsed) {
  if (!parsed || !Array.isArray(parsed.facts)) {
    throw new Error('Memory data is invalid: expected a facts array.');
  }
  return { version: 1, facts: parsed.facts };
}

function normalizeText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

class FileMemoryStore {
  constructor(filePath = getMemoryFilePath()) {
    this.filePath = filePath;
    this.backend = 'file';
  }

  async load() {
    if (!fs.existsSync(this.filePath)) return createEmptyMemory();
    try {
      return normalizeMemory(JSON.parse(fs.readFileSync(this.filePath, 'utf8')));
    } catch (error) {
      throw new Error(`Memory file is unreadable: ${error.message}`);
    }
  }

  async save(memory) {
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, `${JSON.stringify(memory, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tempPath, this.filePath);
  }

  async ensureReady() {
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true });
    fs.accessSync(directory, fs.constants.R_OK | fs.constants.W_OK);
    await this.load();
    return { backend: this.backend };
  }
}

class UpstashMemoryStore {
  constructor(redis, key = DEFAULT_REDIS_KEY) {
    this.redis = redis;
    this.key = key;
    this.backend = 'upstash';
  }

  async load() {
    const value = await this.redis.get(this.key);
    if (value === null || value === undefined) return createEmptyMemory();
    try {
      const parsed = typeof value === 'string' ? JSON.parse(value) : value;
      return normalizeMemory(parsed);
    } catch (error) {
      throw new Error(`Upstash memory data is unreadable: ${error.message}`);
    }
  }

  async save(memory) {
    await this.redis.set(this.key, memory);
  }

  async ensureReady() {
    await this.redis.ping();
    await this.load();
    return { backend: this.backend };
  }
}

function createMemoryStore({ env = process.env, redis } = {}) {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (Boolean(url) !== Boolean(token)) {
    throw new Error('UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be configured together.');
  }
  if (url && token) {
    const client = redis || new Redis({ url, token });
    return new UpstashMemoryStore(client, env.UPSTASH_MEMORY_KEY || DEFAULT_REDIS_KEY);
  }
  return new FileMemoryStore(getMemoryFilePath(env));
}

function containsSensitiveCredential(text) {
  return /(api[ _-]?key|access[ _-]?token|refresh[ _-]?token|password|secret|otp|รหัสผ่าน|รหัส otp)/i.test(text);
}

function scoreFact(item, query) {
  if (!query) return 0;
  const fact = normalizeText(item.fact).toLocaleLowerCase('th-TH');
  const normalizedQuery = normalizeText(query).toLocaleLowerCase('th-TH');
  if (!normalizedQuery) return 0;

  let score = fact.includes(normalizedQuery) ? 10 : 0;
  const tokens = normalizedQuery.split(/[^\p{L}\p{N}]+/u).filter(token => token.length >= 2);
  for (const token of tokens) {
    if (fact.includes(token)) score += 1;
  }
  return score;
}

function createMemoryService({ env = process.env, store = createMemoryStore({ env }) } = {}) {
  let operationQueue = Promise.resolve();
  const run = operation => {
    const result = operationQueue.then(operation, operation);
    operationQueue = result.then(() => undefined, () => undefined);
    return result;
  };

  async function rememberFact(fact, category = 'general', source = 'line') {
    return run(async () => {
      const normalizedFact = normalizeText(fact);
      const normalizedCategory = normalizeText(category) || 'general';
      if (!normalizedFact) throw new Error('Memory fact cannot be empty.');
      if (normalizedFact.length > MAX_FACT_LENGTH) {
        throw new Error(`Memory fact is too long (maximum ${MAX_FACT_LENGTH} characters).`);
      }
      if (containsSensitiveCredential(normalizedFact)) {
        throw new Error('Refusing to store credentials or authentication secrets in memory.');
      }

      const memory = await store.load();
      const now = new Date().toISOString();
      const duplicate = memory.facts.find(item =>
        normalizeText(item.fact).toLocaleLowerCase('th-TH') === normalizedFact.toLocaleLowerCase('th-TH')
      );
      if (duplicate) {
        duplicate.category = normalizedCategory;
        duplicate.source = source;
        duplicate.updatedAt = now;
        await store.save(memory);
        return { created: false, fact: duplicate };
      }

      const entry = {
        id: crypto.randomUUID(),
        category: normalizedCategory,
        fact: normalizedFact,
        source,
        createdAt: now,
        updatedAt: now
      };
      memory.facts.push(entry);
      await store.save(memory);
      return { created: true, fact: entry };
    });
  }

  async function listMemories(query = '', limit = DEFAULT_LIMIT) {
    return run(async () => {
      const safeLimit = Math.max(1, Math.min(Number(limit) || DEFAULT_LIMIT, 50));
      const memory = await store.load();
      return memory.facts
        .map(item => ({ item, score: scoreFact(item, query) }))
        .sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return String(b.item.updatedAt || '').localeCompare(String(a.item.updatedAt || ''));
        })
        .slice(0, safeLimit)
        .map(({ item }) => item);
    });
  }

  async function forgetMemory(queryOrId) {
    return run(async () => {
      const query = normalizeText(queryOrId);
      if (!query) throw new Error('Memory id or search text is required.');
      const memory = await store.load();
      const normalizedQuery = query.toLocaleLowerCase('th-TH');
      const removed = memory.facts.filter(item =>
        item.id === query || normalizeText(item.fact).toLocaleLowerCase('th-TH').includes(normalizedQuery)
      );
      if (removed.length === 0) return [];
      const removedIds = new Set(removed.map(item => item.id));
      memory.facts = memory.facts.filter(item => !removedIds.has(item.id));
      await store.save(memory);
      return removed;
    });
  }

  async function getMemoryContext(query = '') {
    const facts = await listMemories(query, DEFAULT_LIMIT);
    if (facts.length === 0) return 'ยังไม่มีข้อมูลระยะยาวที่บันทึกไว้';
    return facts.map(item => `- [${item.category}] ${item.fact}`).join('\n');
  }

  return {
    ensureMemoryStorageReady: () => store.ensureReady(),
    forgetMemory,
    getMemoryContext,
    listMemories,
    rememberFact,
    store
  };
}

let defaultService;
let defaultSignature;

function getDefaultService() {
  const signature = [
    process.env.UPSTASH_REDIS_REST_URL || '',
    process.env.UPSTASH_REDIS_REST_TOKEN || '',
    process.env.UPSTASH_MEMORY_KEY || '',
    process.env.MEMORY_FILE_PATH || ''
  ].join('\0');
  if (!defaultService || signature !== defaultSignature) {
    defaultService = createMemoryService();
    defaultSignature = signature;
  }
  return defaultService;
}

module.exports = {
  FileMemoryStore,
  UpstashMemoryStore,
  createMemoryService,
  createMemoryStore,
  ensureMemoryStorageReady: (...args) => getDefaultService().ensureMemoryStorageReady(...args),
  forgetMemory: (...args) => getDefaultService().forgetMemory(...args),
  getMemoryContext: (...args) => getDefaultService().getMemoryContext(...args),
  getMemoryFilePath,
  listMemories: (...args) => getDefaultService().listMemories(...args),
  rememberFact: (...args) => getDefaultService().rememberFact(...args)
};
