const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_PATH = path.join(os.homedir(), '.secretary_config.json');

function saveConfig(config) {
  const currentConfig = getConfig() || {};
  const newConfig = { ...currentConfig, ...config };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(newConfig, null, 2));
}

function getConfig() {
  // Load file config first
  const fileConfig = fs.existsSync(CONFIG_PATH) ? JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) : {};

  // Prioritize Environment Variables for Cloud Hosting
  let envGoogleTokens = null;
  if (process.env.GOOGLE_TOKENS) {
    try {
      envGoogleTokens = JSON.parse(process.env.GOOGLE_TOKENS);
    } catch (e) {
      console.error('[CONFIG ERROR]: Failed to parse GOOGLE_TOKENS from environment:', e.message);
    }
  }

  const envConfig = {
    channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN ? process.env.LINE_CHANNEL_ACCESS_TOKEN.trim() : null,
    userId: process.env.LINE_USER_ID ? process.env.LINE_USER_ID.trim() : null,
    channelSecret: process.env.LINE_CHANNEL_SECRET ? process.env.LINE_CHANNEL_SECRET.trim() : null,
    googleClientId: process.env.GOOGLE_CLIENT_ID ? process.env.GOOGLE_CLIENT_ID.trim() : null,
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ? process.env.GOOGLE_CLIENT_SECRET.trim() : null,
    googleTokens: envGoogleTokens,
    geminiApiKey: process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY.trim() : null,
    groqApiKey: process.env.GROQ_API_KEY ? process.env.GROQ_API_KEY.trim() : null,
    selectedCalendarId: process.env.SELECTED_CALENDAR_ID ? process.env.SELECTED_CALENDAR_ID.trim() : null,
    notionApiKey: process.env.NOTION_API_KEY ? process.env.NOTION_API_KEY.trim() : null,
    notionDatabaseId: process.env.NOTION_DATABASE_ID ? process.env.NOTION_DATABASE_ID.trim() : null
  };

  // Merge: Environment variables override file config EXCEPT for tokens if file config has them
  const config = { ...fileConfig, ...envConfig };
  
  // If file has googleTokens and it's newer/exists, we might want to use it.
  if (fileConfig.googleTokens) {
    config.googleTokens = fileConfig.googleTokens;
  }

  // If any core LINE config exists in env or file, return the merged config
  if (config.channelAccessToken) {
    return config;
  }

  if (!fs.existsSync(CONFIG_PATH)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

module.exports = {
  saveConfig,
  getConfig
};
