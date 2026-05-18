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
  const envConfig = {
    channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN,
    userId: process.env.LINE_USER_ID,
    channelSecret: process.env.LINE_CHANNEL_SECRET,
    googleClientId: process.env.GOOGLE_CLIENT_ID,
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET,
    googleTokens: process.env.GOOGLE_TOKENS ? JSON.parse(process.env.GOOGLE_TOKENS) : null,
    geminiApiKey: process.env.GEMINI_API_KEY,
    groqApiKey: process.env.GROQ_API_KEY,
    selectedCalendarId: process.env.SELECTED_CALENDAR_ID,
    notionApiKey: process.env.NOTION_API_KEY,
    notionDatabaseId: process.env.NOTION_DATABASE_ID
  };

  // Merge: Environment variables override file config EXCEPT for tokens if file config has them
  const config = { ...fileConfig, ...envConfig };
  
  // If file has googleTokens and it's newer/exists, we might want to use it.
  // But for Render, the file is lost on restart. 
  // During runtime, we want to use the one we just saved to the file.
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
