const path = require('path');

function assertRuntimeConfiguration(config, env = process.env) {
  const problems = [];
  const hasUpstashUrl = Boolean(env.UPSTASH_REDIS_REST_URL);
  const hasUpstashToken = Boolean(env.UPSTASH_REDIS_REST_TOKEN);
  const hasUpstash = hasUpstashUrl && hasUpstashToken;

  if (!config || !config.channelAccessToken) problems.push('LINE_CHANNEL_ACCESS_TOKEN');
  if (!config || !config.channelSecret) problems.push('LINE_CHANNEL_SECRET');
  if (!config || !config.userId) problems.push('LINE_USER_ID');

  const hasNotionKey = Boolean(config && config.notionApiKey);
  const hasNotionDatabase = Boolean(config && config.notionDatabaseId);
  if (hasNotionKey !== hasNotionDatabase) {
    problems.push('NOTION_API_KEY and NOTION_DATABASE_ID must be configured together');
  }

  if (config && config.googleTokens && (!config.googleClientId || !config.googleClientSecret)) {
    problems.push('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required when GOOGLE_TOKENS is configured');
  }

  if (hasUpstashUrl !== hasUpstashToken) {
    problems.push('UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be configured together');
  }

  if (env.NODE_ENV === 'production') {
    if (!env.CRON_SECRET) problems.push('CRON_SECRET');
    if (!hasUpstash && !env.MEMORY_FILE_PATH) {
      problems.push('persistent storage (Upstash credentials or MEMORY_FILE_PATH)');
    }
    if (!hasUpstash && env.MEMORY_FILE_PATH && !path.isAbsolute(env.MEMORY_FILE_PATH)) {
      problems.push('MEMORY_FILE_PATH must be an absolute path in production');
    }
    if (!hasUpstash && env.RUNTIME_STATE_FILE_PATH && !path.isAbsolute(env.RUNTIME_STATE_FILE_PATH)) {
      problems.push('RUNTIME_STATE_FILE_PATH must be an absolute path in production');
    }
  }

  if (problems.length > 0) {
    throw new Error(`Runtime configuration is incomplete: ${problems.join(', ')}`);
  }
}

module.exports = { assertRuntimeConfiguration };
