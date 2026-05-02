require('dotenv').config();
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { google } = require('googleapis');
const { getConfig } = require('./lib/config');

async function testDirectAPI() {
  console.log('--- Direct Google API Test ---');
  const config = getConfig();
  
  const oAuth2Client = new google.auth.OAuth2(
    config.googleClientId,
    config.googleClientSecret,
    'http://127.0.0.1'
  );
  oAuth2Client.setCredentials(config.googleTokens);

  const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
  
  try {
    console.log('Fetching calendar list to verify write access...');
    const list = await calendar.calendarList.list();
    const primary = list.data.items.find(c => c.primary) || list.data.items[0];
    console.log(`Using Calendar: ${primary.summary} (${primary.id})`);
    console.log('Access Role:', primary.accessRole);

    if (primary.accessRole !== 'owner' && primary.accessRole !== 'writer') {
      console.error('❌ Warning: You do not have write access to this calendar!');
    }

    console.log('Attempting to create a test event...');
    const res = await calendar.events.insert({
      calendarId: config.selectedCalendarId || 'primary',
      resource: {
        summary: 'Direct API Test Event',
        start: { dateTime: new Date().toISOString() },
        end: { dateTime: new Date(Date.now() + 3600000).toISOString() }
      }
    });
    console.log('✅ Success! Event created at:', res.data.htmlLink);
  } catch (error) {
    console.error('❌ API Error:', error.message);
    if (error.response) console.error('Details:', JSON.stringify(error.response.data, null, 2));
  }
}

testDirectAPI();
