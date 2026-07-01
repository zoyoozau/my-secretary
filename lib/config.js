const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_PATH = path.join(os.homedir(), '.secretary_config.json');

function parseLineNotionUserMap(value) {
  if (!value) return {};

  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch (error) {
      throw new Error('LINE_NOTION_USER_MAP must be a valid JSON object.');
    }
  }

  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error('LINE_NOTION_USER_MAP must be a JSON object of LINE user IDs to Notion Author values.');
  }

  const normalized = {};
  for (const [lineUserId, notionAuthor] of Object.entries(parsed)) {
    if (!lineUserId.trim() || typeof notionAuthor !== 'string' || !notionAuthor.trim()) {
      throw new Error('LINE_NOTION_USER_MAP entries must have non-empty LINE user IDs and Notion Author values.');
    }
    normalized[lineUserId.trim()] = notionAuthor.trim();
  }
  return normalized;
}

function readFileConfig() {
  if (!fs.existsSync(CONFIG_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid JSON in ${CONFIG_PATH}: ${error.message}`);
  }
}

function saveConfig(config) {
  // Persist only values intentionally written by the CLI. Copying getConfig()
  // here would duplicate every environment secret into a local file.
  const currentConfig = readFileConfig();
  const newConfig = { ...currentConfig, ...config };
  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(newConfig, null, 2)}\n`, { mode: 0o600 });
}

function getConfig() {
  const fileConfig = readFileConfig();

  // Prioritize Environment Variables for Cloud Hosting
  let envGoogleTokens = null;
  if (process.env.GOOGLE_TOKENS) {
    try {
      envGoogleTokens = JSON.parse(process.env.GOOGLE_TOKENS);
    } catch (e) {
      console.error('[CONFIG ERROR]: Failed to parse GOOGLE_TOKENS from environment:', e.message);
    }
  }

  const envConfig = {};
  const envMappings = {
    LINE_CHANNEL_ACCESS_TOKEN: 'channelAccessToken',
    LINE_USER_ID: 'userId',
    LINE_CHANNEL_SECRET: 'channelSecret',
    GOOGLE_CLIENT_ID: 'googleClientId',
    GOOGLE_CLIENT_SECRET: 'googleClientSecret',
    GEMINI_API_KEY: 'geminiApiKey',
    GROQ_API_KEY: 'groqApiKey',
    GOOGLE_MAPS_API_KEY: 'googleMapsApiKey',
    SELECTED_CALENDAR_ID: 'selectedCalendarId',
    NOTION_API_KEY: 'notionApiKey',
    NOTION_DATABASE_ID: 'notionDatabaseId'
  };

  for (const [envName, configName] of Object.entries(envMappings)) {
    if (process.env[envName]) envConfig[configName] = process.env[envName].trim();
  }
  if (process.env.LINE_NOTION_USER_MAP) {
    envConfig.lineNotionUserMap = parseLineNotionUserMap(process.env.LINE_NOTION_USER_MAP);
  }
  if (envGoogleTokens) envConfig.googleTokens = envGoogleTokens;

  // Environment variables are authoritative in cloud deployments.
  const config = { ...fileConfig, ...envConfig };
  return Object.keys(config).length > 0 ? config : null;
}

module.exports = {
  saveConfig,
  getConfig,
  parseLineNotionUserMap
};
