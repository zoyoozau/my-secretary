require('dotenv').config();
const axios = require('axios');
const { getConfig } = require('./lib/config');

async function testAxios() {
  console.log('--- Direct Axios Event Test ---');
  const config = getConfig();
  const token = config.googleTokens.access_token;
  
  const event = {
    summary: 'Axios Test Event',
    start: { dateTime: new Date().toISOString() },
    end: { dateTime: new Date(Date.now() + 3600000).toISOString() }
  };

  try {
    const response = await axios.post(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events',
      event,
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      }
    );
    console.log('✅ Success! Event created:', response.data.htmlLink);
  } catch (error) {
    console.error('❌ Failed:', error.response ? error.response.data : error.message);
  }
}

testAxios();
