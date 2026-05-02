require('dotenv').config();
const { google } = require('googleapis');
const { getConfig, saveConfig } = require('./lib/config');

async function forceRefresh() {
  console.log('--- FORCING Token Refresh with Scopes (Fixed) ---');
  const config = getConfig();
  
  const oAuth2Client = new google.auth.OAuth2(
    config.googleClientId,
    config.googleClientSecret,
    'http://127.0.0.1'
  );
  
  oAuth2Client.setCredentials({
      refresh_token: config.googleTokens.refresh_token
  });

  try {
    console.log('Requesting new access_token...');
    const resRefresh = await oAuth2Client.getAccessToken();
    const accessToken = resRefresh.token;
    console.log('✅ Access Token obtained!');
    
    // Test creation directly with the new token
    const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
    console.log('Testing event creation...');
    const res = await calendar.events.insert({
      calendarId: 'primary',
      resource: {
        summary: 'REFRESHED SUCCESS TEST',
        start: { dateTime: new Date().toISOString() },
        end: { dateTime: new Date(Date.now() + 3600000).toISOString() }
      }
    });
    console.log('🚀 SUCCESS! Event created at:', res.data.htmlLink);
    
    // If successful, update the config
    saveConfig({ 
        googleTokens: {
            ...config.googleTokens,
            access_token: accessToken
        } 
    });
    console.log('Config updated with working token.');

  } catch (error) {
    console.error('❌ Failed:', error.message);
    if (error.response) console.error('Details:', JSON.stringify(error.response.data, null, 2));
  }
}

forceRefresh();
