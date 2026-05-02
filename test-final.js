require('dotenv').config();
const { google } = require('googleapis');
const { getConfig } = require('./lib/config');

async function testFullCalendar() {
  console.log('--- Testing FULL Calendar Access ---');
  const config = getConfig();
  
  const oAuth2Client = new google.auth.OAuth2(
    config.googleClientId,
    config.googleClientSecret,
    'http://127.0.0.1'
  );
  oAuth2Client.setCredentials(config.googleTokens);

  const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
  
  try {
    console.log('Attempting to create event on PRIMARY calendar (usually most stable)...');
    const res = await calendar.events.insert({
      calendarId: 'primary',
      resource: {
        summary: 'Final Breakthrough Test',
        start: { dateTime: new Date().toISOString() },
        end: { dateTime: new Date(Date.now() + 3600000).toISOString() }
      }
    });
    console.log('✅ Success on Primary! Link:', res.data.htmlLink);
  } catch (error) {
    console.error('❌ Failed on Primary:', error.message);
    if (error.response) console.error('Details:', JSON.stringify(error.response.data, null, 2));
    
    console.log('\nRetrying with TARGET calendar (ID ครอบครัว)...');
    try {
        const resTarget = await calendar.events.insert({
            calendarId: config.selectedCalendarId,
            resource: {
              summary: 'Target Breakthrough Test',
              start: { dateTime: new Date().toISOString() },
              end: { dateTime: new Date(Date.now() + 3600000).toISOString() }
            }
          });
          console.log('✅ Success on Target! Link:', resTarget.data.htmlLink);
    } catch (error2) {
        console.error('❌ Failed on Target as well:', error2.message);
    }
  }
}

testFullCalendar();
