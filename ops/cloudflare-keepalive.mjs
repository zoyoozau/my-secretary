const RETRY_DELAYS_MS = [0, 5_000, 15_000];

export function validateTargetUrl(rawUrl) {
  const target = new URL(rawUrl);
  if (target.protocol !== 'https:' || target.pathname !== '/ping') {
    throw new Error('TARGET_URL must be an HTTPS /ping endpoint.');
  }
  return target.toString();
}

async function wait(delayMs) {
  if (delayMs > 0) {
    await new Promise(resolve => setTimeout(resolve, delayMs));
  }
}

export async function pingTarget(env, { fetchImpl = fetch, waitImpl = wait } = {}) {
  const targetUrl = validateTargetUrl(env.TARGET_URL);
  let lastError;

  for (const delayMs of RETRY_DELAYS_MS) {
    await waitImpl(delayMs);
    try {
      const response = await fetchImpl(targetUrl, {
        redirect: 'manual'
      });
      const responseText = await response.text();
      if (!response.ok || responseText.trim() !== 'pong') {
        throw new Error(`Unexpected target response: HTTP ${response.status}.`);
      }
      return response.status;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error('Keep-alive request failed.');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.pathname !== '/health') {
      return new Response('Not found.', { status: 404 });
    }

    try {
      await pingTarget(env);
      return Response.json(
        { ok: true, target: 'healthy' },
        { headers: { 'cache-control': 'no-store' } }
      );
    } catch (error) {
      console.error('Manual health probe failed:', error.message);
      return Response.json(
        { ok: false, target: 'unreachable' },
        { status: 502, headers: { 'cache-control': 'no-store' } }
      );
    }
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      pingTarget(env).catch(error => {
        console.error('Scheduled keep-alive failed:', error.message);
        throw error;
      })
    );
  }
};
