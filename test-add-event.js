require('dotenv').config();
const { createEvent } = require('./lib/calendar');

async function testAddEvent() {
  console.log('--- Testing Add Event to Google Calendar ---');
  
  const summary = 'ทดสอบเพิ่มกิจกรรมจากเลขา AI';
  const now = new Date();
  const startTime = new Date(now.getTime() + (60 * 60 * 1000)).toISOString(); // 1 hour from now
  const endTime = new Date(now.getTime() + (2 * 60 * 60 * 1000)).toISOString(); // 2 hours from now

  try {
    console.log(`Adding event: "${summary}" at ${startTime}`);
    const result = await createEvent(summary, startTime, endTime);
    console.log('✅ Success! Event created.');
    console.log('Event Link:', result.htmlLink);
  } catch (error) {
    console.error('❌ Failed to add event:');
    console.error('Message:', error.message);
    if (error.response) {
      console.error('API Error:', JSON.stringify(error.response.data, null, 2));
    }
  }
}

testAddEvent();
