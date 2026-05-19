require('dotenv').config();
const { google } = require('googleapis');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_PATH = path.join(os.homedir(), '.secretary_config.json');

async function check() {
  console.log('--- GOOGLE CALENDAR DIAGNOSTIC ---');
  
  const config = fs.existsSync(CONFIG_PATH) ? JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) : {};
  
  const clientId = config.googleClientId;
  const clientSecret = config.googleClientSecret;
  const tokens = config.googleTokens;

  if (!clientId || !clientSecret || !tokens) {
    console.error('❌ Missing credentials in ~/.secretary_config.json');
    return;
  }

  console.log(`Checking Client ID: ${clientId.substring(0, 20)}...`);
  console.log(`Checking Client Secret: ${clientSecret.substring(0, 10)}...`);

  const oAuth2Client = new google.auth.OAuth2(clientId, clientSecret, 'http://127.0.0.1');
  oAuth2Client.setCredentials(tokens);

  try {
    console.log('Attempting to refresh access token...');
    const { credentials } = await oAuth2Client.refreshAccessToken();
    console.log('✅ Token refresh successful!');
    
    const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
    console.log('Attempting to list calendars...');
    const res = await calendar.calendarList.list();
    console.log(`✅ Success! Found ${res.data.items.length} calendars.`);
    
    console.log('\n--- RENDER CONFIGURATION GUIDE ---');
    console.log('Use these EXACT values in Render Environment Variables:');
    console.log(`GOOGLE_CLIENT_ID: ${clientId}`);
    console.log(`GOOGLE_CLIENT_SECRET: ${clientSecret}`);
    console.log(`GOOGLE_TOKENS: ${JSON.stringify(credentials)}`);
    
  } catch (error) {
    console.error('❌ DIAGNOSTIC FAILED:', error.message);
    if (error.message.includes('invalid_grant')) {
      console.error('\nCAUSE: The Refresh Token is no longer valid for this Client ID/Secret.');
      console.error('ACTION: Run "moo google-auth" again, then "moo google-token <CODE>", then run this check again.');
    }
  }
}

check();
