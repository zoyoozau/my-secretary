require('dotenv').config();
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { google } = require('googleapis');
const { getConfig } = require('./lib/config');

async function testCleanToken() {
  console.log('--- Clean Token Scope Test ---');
  const config = getConfig();
  
  const oAuth2Client = new google.auth.OAuth2(
    config.googleClientId,
    config.googleClientSecret,
    'http://127.0.0.1'
  );
  
  // Create a clean token object with ONLY the new token string
  const cleanTokens = {
    access_token: config.googleTokens.access_token,
    refresh_token: config.googleTokens.refresh_token,
    scope: 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly',
    token_type: 'Bearer',
    expiry_date: config.googleTokens.expiry_date
  };

  oAuth2Client.setCredentials(cleanTokens);
  const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
  
  try {
    console.log('Attempting to create event on Primary with manual scopes...');
    const res = await calendar.events.insert({
      calendarId: 'primary',
      resource: {
        summary: 'Final Clean Test Event',
        start: { dateTime: new Date().toISOString() },
        end: { dateTime: new Date(Date.now() + 3600000).toISOString() }
      }
    });
    console.log('✅ Success! Link:', res.data.htmlLink);
  } catch (error) {
    console.error('❌ Still Failed:', error.message);
    if (error.response) console.error('Details:', JSON.stringify(error.response.data, null, 2));
  }
}

testCleanToken();
