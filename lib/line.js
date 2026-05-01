const { messagingApi } = require('@line/bot-sdk');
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
  if (!fs.existsSync(CONFIG_PATH)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

async function sendLineMessage(message) {
  const config = getConfig();
  if (!config || !config.channelAccessToken || !config.userId) {
    throw new Error('LINE Configuration incomplete. Use "secretary config --token <token> --user <userId>" first.');
  }

  const client = new messagingApi.MessagingApiClient({
    channelAccessToken: config.channelAccessToken
  });

  try {
    await client.pushMessage({
      to: config.userId,
      messages: [{ type: 'text', text: message }]
    });
  } catch (error) {
    console.error('Error sending LINE message:', error.body || error.message);
    throw error;
  }
}

module.exports = {
  saveConfig,
  getConfig,
  sendLineMessage
};
