const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Redis } = require('@upstash/redis');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_STATE_PATH = path.join(PROJECT_ROOT, 'data', 'runtime-state.json');
const DEFAULT_REDIS_PREFIX = 'secretary-bot:runtime:v1';
const MAX_DELIVERY_AGE_SECONDS = 45 * 24 * 60 * 60;

function getRuntimeStateFilePath(env = process.env) {
  if (env.RUNTIME_STATE_FILE_PATH) return env.RUNTIME_STATE_FILE_PATH;
  if (env.MEMORY_FILE_PATH) {
    return path.join(path.dirname(env.MEMORY_FILE_PATH), 'secretary-runtime-state.json');
  }
  return DEFAULT_STATE_PATH;
}

function createEmptyState() {
  return { version: 2, pendingCalendarCreates: {}, deliveries: {}, lineSubscribers: [] };
}

function normalizeState(parsed) {
  return {
    version: 2,
    pendingCalendarCreates: parsed && typeof parsed.pendingCalendarCreates === 'object'
      ? parsed.pendingCalendarCreates
      : {},
    deliveries: parsed && typeof parsed.deliveries === 'object'
      ? parsed.deliveries
      : {},
    lineSubscribers: parsed && Array.isArray(parsed.lineSubscribers)
      ? [...new Set(parsed.lineSubscribers.filter(Boolean))]
      : []
  };
}

function retryKeyFor(deliveryKey) {
  const bytes = crypto.createHash('sha256')
    .update(`secretary-bot:${deliveryKey}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

class FileRuntimeStateStore {
  constructor(filePath = getRuntimeStateFilePath()) {
    this.filePath = filePath;
    this.backend = 'file';
  }

  async load() {
    if (!fs.existsSync(this.filePath)) return createEmptyState();
    try {
      return normalizeState(JSON.parse(fs.readFileSync(this.filePath, 'utf8')));
    } catch (error) {
      throw new Error(`Runtime state file is unreadable: ${error.message}`);
    }
  }

  async save(state) {
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tempPath, this.filePath);
  }

  cleanup(state, now = Date.now()) {
    for (const [id, pending] of Object.entries(state.pendingCalendarCreates)) {
      if (!pending || pending.expiresAt <= now) delete state.pendingCalendarCreates[id];
    }
    for (const [key, delivery] of Object.entries(state.deliveries)) {
      const timestamp = Date.parse(delivery.sentAt || delivery.createdAt || '');
      if (!Number.isFinite(timestamp) || now - timestamp > MAX_DELIVERY_AGE_SECONDS * 1000) {
        delete state.deliveries[key];
      }
    }
  }

  async ensureReady() {
    const state = await this.load();
    await this.save(state);
    return { backend: this.backend };
  }

  async storePendingCalendarCreate(args, ttlMs = 10 * 60 * 1000) {
    const state = await this.load();
    const now = Date.now();
    this.cleanup(state, now);
    const id = crypto.randomUUID();
    state.pendingCalendarCreates[id] = {
      args,
      createdAt: new Date(now).toISOString(),
      expiresAt: now + ttlMs
    };
    await this.save(state);
    return id;
  }

  async takePendingCalendarCreate(id) {
    const state = await this.load();
    const now = Date.now();
    this.cleanup(state, now);
    const pending = state.pendingCalendarCreates[id];
    delete state.pendingCalendarCreates[id];
    await this.save(state);
    return pending && pending.expiresAt > now ? pending.args : null;
  }

  async prepareDelivery(deliveryKey) {
    const state = await this.load();
    this.cleanup(state);
    const existing = state.deliveries[deliveryKey];
    if (existing && existing.status === 'sent') {
      await this.save(state);
      return { alreadySent: true, retryKey: existing.retryKey };
    }
    const delivery = existing || {
      status: 'pending',
      retryKey: retryKeyFor(deliveryKey),
      createdAt: new Date().toISOString()
    };
    state.deliveries[deliveryKey] = delivery;
    await this.save(state);
    return { alreadySent: false, retryKey: delivery.retryKey };
  }

  async markDeliverySent(deliveryKey) {
    const state = await this.load();
    const delivery = state.deliveries[deliveryKey] || {
      retryKey: retryKeyFor(deliveryKey),
      createdAt: new Date().toISOString()
    };
    delivery.status = 'sent';
    delivery.sentAt = new Date().toISOString();
    state.deliveries[deliveryKey] = delivery;
    this.cleanup(state);
    await this.save(state);
  }

  async addLineSubscriber(userId) {
    if (!userId) return false;
    const state = await this.load();
    if (state.lineSubscribers.includes(userId)) return false;
    state.lineSubscribers.push(userId);
    await this.save(state);
    return true;
  }

  async removeLineSubscriber(userId) {
    if (!userId) return false;
    const state = await this.load();
    const nextSubscribers = state.lineSubscribers.filter(id => id !== userId);
    if (nextSubscribers.length === state.lineSubscribers.length) return false;
    state.lineSubscribers = nextSubscribers;
    await this.save(state);
    return true;
  }

  async listLineSubscribers() {
    const state = await this.load();
    return [...state.lineSubscribers].sort();
  }
}

class UpstashRuntimeStateStore {
  constructor(redis, prefix = DEFAULT_REDIS_PREFIX) {
    this.redis = redis;
    this.prefix = prefix;
    this.backend = 'upstash';
  }

  pendingKey(id) {
    return `${this.prefix}:pending-calendar:${id}`;
  }

  deliveryKey(deliveryKey) {
    return `${this.prefix}:delivery:${deliveryKey}`;
  }

  subscribersKey() {
    return `${this.prefix}:line-subscribers`;
  }

  async ensureReady() {
    await this.redis.ping();
    return { backend: this.backend };
  }

  async storePendingCalendarCreate(args, ttlMs = 10 * 60 * 1000) {
    const id = crypto.randomUUID();
    await this.redis.set(this.pendingKey(id), { args }, { px: ttlMs });
    return id;
  }

  async takePendingCalendarCreate(id) {
    if (!id) return null;
    const pending = await this.redis.getdel(this.pendingKey(id));
    if (!pending) return null;
    const parsed = typeof pending === 'string' ? JSON.parse(pending) : pending;
    return parsed.args || null;
  }

  async prepareDelivery(deliveryKey) {
    const retryKey = retryKeyFor(deliveryKey);
    const alreadySent = Boolean(await this.redis.exists(this.deliveryKey(deliveryKey)));
    return { alreadySent, retryKey };
  }

  async markDeliverySent(deliveryKey) {
    await this.redis.set(this.deliveryKey(deliveryKey), 'sent', { ex: MAX_DELIVERY_AGE_SECONDS });
  }

  async addLineSubscriber(userId) {
    if (!userId) return false;
    return Boolean(await this.redis.sadd(this.subscribersKey(), userId));
  }

  async removeLineSubscriber(userId) {
    if (!userId) return false;
    return Boolean(await this.redis.srem(this.subscribersKey(), userId));
  }

  async listLineSubscribers() {
    const subscribers = await this.redis.smembers(this.subscribersKey());
    return [...new Set((subscribers || []).filter(Boolean))].sort();
  }
}

function createRuntimeStateStore({ env = process.env, filePath, redis } = {}) {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (Boolean(url) !== Boolean(token)) {
    throw new Error('UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be configured together.');
  }
  if (url && token) {
    const client = redis || new Redis({ url, token });
    return new UpstashRuntimeStateStore(client, env.UPSTASH_RUNTIME_PREFIX || DEFAULT_REDIS_PREFIX);
  }
  return new FileRuntimeStateStore(filePath || getRuntimeStateFilePath(env));
}

module.exports = {
  FileRuntimeStateStore,
  RuntimeStateStore: FileRuntimeStateStore,
  UpstashRuntimeStateStore,
  createRuntimeStateStore,
  getRuntimeStateFilePath,
  retryKeyFor
};
