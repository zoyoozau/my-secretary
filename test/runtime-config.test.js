const assert = require('node:assert/strict');
const test = require('node:test');

const { assertRuntimeConfiguration } = require('../lib/runtime-config');

const lineConfig = {
  channelAccessToken: 'test-token',
  channelSecret: 'test-secret',
  userId: 'owner'
};

test('requires durable storage and cron authentication in production', () => {
  assert.throws(
    () => assertRuntimeConfiguration(lineConfig, { NODE_ENV: 'production' }),
    error => {
      assert.match(error.message, /CRON_SECRET/);
      assert.match(error.message, /persistent storage/);
      return true;
    }
  );
});

test('accepts complete production runtime configuration', () => {
  assert.doesNotThrow(() => assertRuntimeConfiguration(lineConfig, {
    NODE_ENV: 'production',
    CRON_SECRET: 'test-cron-secret',
    MEMORY_FILE_PATH: '/var/data/secretary-memory.json',
    RUNTIME_STATE_FILE_PATH: '/var/data/secretary-runtime-state.json'
  }));
});

test('accepts Upstash as production persistence without a disk path', () => {
  assert.doesNotThrow(() => assertRuntimeConfiguration(lineConfig, {
    NODE_ENV: 'production',
    CRON_SECRET: 'test-cron-secret',
    UPSTASH_REDIS_REST_URL: 'https://redis.test',
    UPSTASH_REDIS_REST_TOKEN: 'test-token'
  }));
});

test('rejects partial Upstash credentials', () => {
  assert.throws(
    () => assertRuntimeConfiguration(lineConfig, {
      UPSTASH_REDIS_REST_URL: 'https://redis.test'
    }),
    /must be configured together/
  );
});
