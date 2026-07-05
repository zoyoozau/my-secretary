class FakeRedis {
  constructor() {
    this.values = new Map();
    this.setCalls = [];
  }

  clone(value) {
    return value === undefined ? undefined : structuredClone(value);
  }

  async ping() {
    return 'PONG';
  }

  async get(key) {
    return this.values.has(key) ? this.clone(this.values.get(key)) : null;
  }

  async set(key, value, options) {
    this.values.set(key, this.clone(value));
    this.setCalls.push({ key, value: this.clone(value), options });
    return 'OK';
  }

  async getdel(key) {
    const value = await this.get(key);
    this.values.delete(key);
    return value;
  }

  async exists(key) {
    return this.values.has(key) ? 1 : 0;
  }

  async sadd(key, ...members) {
    const existing = new Set((await this.get(key)) || []);
    let added = 0;
    for (const member of members) {
      if (!existing.has(member)) {
        existing.add(member);
        added++;
      }
    }
    this.values.set(key, [...existing]);
    return added;
  }

  async srem(key, ...members) {
    const existing = new Set((await this.get(key)) || []);
    let removed = 0;
    for (const member of members) {
      if (existing.delete(member)) removed++;
    }
    this.values.set(key, [...existing]);
    return removed;
  }

  async smembers(key) {
    return (await this.get(key)) || [];
  }
}

module.exports = { FakeRedis };
