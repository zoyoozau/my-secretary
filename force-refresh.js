require('dotenv').config();
const { google } = require('googleapis');
const { getConfig, saveConfig } = require('./lib/config');

async function forceRefresh() {
  console.log('--- FORCING Token Refresh with Scopes (Fixed) ---');
  const config = getConfig();
  if (!config || !config.googleClientId || !config.googleClientSecret || !config.googleTokens?.refresh_token) {
    console.error('❌ Google credentials or refresh token are missing.');
    return;
  }
  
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
    
    // Verify read access without creating a surprise calendar event.
    const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
    console.log('Testing calendar read access...');
    await calendar.events.list({
      calendarId: config.selectedCalendarId || 'primary',
      timeMin: new Date().toISOString(),
      maxResults: 1,
      singleEvents: true
    });
    console.log('🚀 SUCCESS! Calendar access verified.');
    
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
