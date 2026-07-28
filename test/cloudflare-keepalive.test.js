const assert = require('node:assert/strict');
const test = require('node:test');

const TARGET_URL = 'https://my-secretary-vila.onrender.com/ping';

test('Cloudflare keep-alive accepts only an HTTPS /ping target', async () => {
  const { validateTargetUrl } = await import('../ops/cloudflare-keepalive.mjs');

  assert.equal(validateTargetUrl(TARGET_URL), TARGET_URL);
  assert.throws(
    () => validateTargetUrl('http://my-secretary-vila.onrender.com/ping'),
    /HTTPS \/ping/
  );
  assert.throws(
    () => validateTargetUrl('https://my-secretary-vila.onrender.com/webhook'),
    /HTTPS \/ping/
  );
});

test('Cloudflare keep-alive retries a failed probe and validates pong', async () => {
  const { pingTarget } = await import('../ops/cloudflare-keepalive.mjs');
  const delays = [];
  let attempts = 0;
  let requestOptions;

  const status = await pingTarget(
    { TARGET_URL },
    {
      waitImpl: async delayMs => delays.push(delayMs),
      fetchImpl: async (_url, options) => {
        attempts += 1;
        requestOptions = options;
        if (attempts === 1) {
          return new Response('starting', { status: 503 });
        }
        return new Response('pong', { status: 200 });
      }
    }
  );

  assert.equal(status, 200);
  assert.equal(attempts, 2);
  assert.deepEqual(delays, [0, 5_000]);
  assert.deepEqual(requestOptions, { redirect: 'manual' });
});

test('Cloudflare keep-alive health endpoint checks the target', async () => {
  const worker = (await import('../ops/cloudflare-keepalive.mjs')).default;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('pong', { status: 200 });

  try {
    const response = await worker.fetch(
      new Request('https://secretary-bot-keepalive.example/health'),
      { TARGET_URL }
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, target: 'healthy' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
