require('dotenv').config();
const { createEvent } = require('./lib/calendar');

async function testAddEvent() {
  console.log('--- Final Local Test (PRIMARY) ---');
  
  const summary = 'FINAL BREAKTHROUGH TEST';
  const now = new Date();
  const startTime = new Date(now.getTime() + 3600000).toISOString();
  const endTime = new Date(now.getTime() + 7200000).toISOString();

  try {
    console.log(`Adding event to Primary...`);
    // Testing directly against primary to remove one variable
    const { google } = require('googleapis');
    const { getConfig } = require('./lib/config');
    const config = getConfig();
    const oAuth2Client = new google.auth.OAuth2(config.googleClientId, config.googleClientSecret, 'http://127.0.0.1');
    oAuth2Client.setCredentials(config.googleTokens);
    const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
    
    const res = await calendar.events.insert({
      calendarId: 'primary',
      resource: { summary, start: { dateTime: startTime }, end: { dateTime: endTime } }
    });
    
    console.log('✅ Success! Event created:', res.data.htmlLink);
  } catch (error) {
    console.error('❌ Failed:', error.message);
  }
}

testAddEvent();
