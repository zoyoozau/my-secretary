require('dotenv').config();
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { google } = require('googleapis');
const { getConfig } = require('./lib/config');

async function testScopedAPI() {
  console.log('--- Scoped Google API Test ---');
  const config = getConfig();
  
  const oAuth2Client = new google.auth.OAuth2(
    config.googleClientId,
    config.googleClientSecret,
    'http://127.0.0.1'
  );
  oAuth2Client.setCredentials(config.googleTokens);

  // Use a clean version of the API
  const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
  
  try {
    console.log('Testing event creation on PRIMARY calendar first...');
    const res = await calendar.events.insert({
      calendarId: 'primary',
      resource: {
        summary: 'Primary Test Event',
        start: { dateTime: new Date().toISOString() },
        end: { dateTime: new Date(Date.now() + 3600000).toISOString() }
      }
    });
    console.log('✅ Success on Primary! Link:', res.data.htmlLink);

    const targetId = config.selectedCalendarId;
    if (targetId && targetId !== 'primary') {
      console.log(`Testing event creation on TARGET calendar: ${targetId}...`);
      const resTarget = await calendar.events.insert({
        calendarId: targetId,
        resource: {
          summary: 'Target Test Event',
          start: { dateTime: new Date().toISOString() },
          end: { dateTime: new Date(Date.now() + 3600000).toISOString() }
        }
      });
      console.log('✅ Success on Target! Link:', resTarget.data.htmlLink);
    }
  } catch (error) {
    console.error('❌ API Error:', error.message);
    if (error.response) console.error('Details:', JSON.stringify(error.response.data, null, 2));
  }
}

testScopedAPI();
