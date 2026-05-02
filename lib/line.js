const { messagingApi } = require('@line/bot-sdk');
const { getConfig, saveConfig } = require('./config');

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
