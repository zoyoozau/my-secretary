require('dotenv').config();
const { google } = require('googleapis');
const { getConfig } = require('./lib/config');

function redact(value) {
  if (!value) return '(missing)';
  const text = String(value);
  return text.length <= 8 ? '********' : `${text.slice(0, 4)}…${text.slice(-4)}`;
}

async function check() {
  console.log('--- GOOGLE CALENDAR DIAGNOSTIC ---');
  
  const config = getConfig() || {};
  
  const clientId = config.googleClientId;
  const clientSecret = config.googleClientSecret;
  const tokens = config.googleTokens;

  if (!clientId || !clientSecret || !tokens) {
    console.error('❌ Missing Google credentials in environment variables or ~/.secretary_config.json');
    return;
  }

  console.log(`Checking Client ID: ${redact(clientId)}`);
  console.log(`Checking Client Secret: ${redact(clientSecret)}`);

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
    
    console.log('\n✅ Credentials and tokens are valid.');
    console.log('Copy secrets to Render directly from the secure source; this diagnostic intentionally never prints them.');
    console.log(`Token expiry: ${credentials.expiry_date ? new Date(credentials.expiry_date).toISOString() : '(not provided)'}`);
    
  } catch (error) {
    console.error('❌ DIAGNOSTIC FAILED:', error.message);
    if (error.message.includes('invalid_grant')) {
      console.error('\nCAUSE: The Refresh Token is no longer valid for this Client ID/Secret.');
      console.error('ACTION: Run "moo google-auth" again, then "moo google-token <CODE>", then run this check again.');
    }
  }
}

check();
