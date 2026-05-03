require('dotenv').config();
const express = require('express');
const { middleware, messagingApi } = require('@line/bot-sdk');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const cron = require('node-cron');
const { getConfig } = require('./lib/config');
const { listTasks } = require('./lib/storage');
const { listUpcomingEvents, createEvent } = require('./lib/calendar');
const { isToday, parseISO, format, addMinutes, isAfter, isBefore, differenceInMinutes } = require('date-fns');
const { formatInTimeZone, toDate } = require('date-fns-tz');

const app = express();
const config = getConfig();

if (!config || !config.channelAccessToken || !config.channelSecret || !config.userId) {
  console.error('Missing LINE configuration (Token, Secret, or User ID).');
  process.exit(1);
}

// Initialize AI
const genAI = config.geminiApiKey ? new GoogleGenerativeAI(config.geminiApiKey) : null;

const lineConfig = {
  channelAccessToken: config.channelAccessToken,
  channelSecret: config.channelSecret,
};

const client = new messagingApi.MessagingApiClient({
  channelAccessToken: config.channelAccessToken
});

// State to prevent duplicate notifications
const notifiedEvents = new Set();

app.post('/webhook', middleware(lineConfig), (req, res) => {
  console.log('--- Webhook Request Received ---');
  Promise.all(req.body.events.map(handleEvent))
    .then((result) => res.json(result))
    .catch((err) => {
      console.error('Webhook Error:', err);
      res.status(500).end();
    });
});

async function handleEvent(event) {
  if (event.type !== 'message' || event.message.type !== 'text') {
    return Promise.resolve(null);
  }

  const userMessage = event.message.text.trim();
  console.log(`[USER]: ${userMessage}`);

  if (userMessage === 'วันนี้มีอะไร' || userMessage.toLowerCase() === 'today' || userMessage === 'ตารางวันนี้' || userMessage.includes('มีอะไรบ้าง')) {
    return replySummary(event.replyToken);
  }

  if (genAI) {
    return replyWithAI(event.replyToken, userMessage);
  }

  return client.replyMessage({
    replyToken: event.replyToken,
    messages: [{ type: 'text', text: 'สวัสดีค่ะ! พิมพ์ "วันนี้มีอะไร" เพื่อดูตารางงานนะคะ' }]
  });
}

async function getDailySummaryData() {
  const tasks = listTasks();
  const todayTasks = tasks.filter(t => !t.completed);
  
  let calendarData = '';
  try {
    const config = getConfig();
    if (config && config.googleTokens) {
      const events = await listUpcomingEvents();
      const todayEvents = events.filter(event => {
        const start = event.start.dateTime || event.start.date;
        return isToday(parseISO(start));
      });

      if (todayEvents.length > 0) {
        todayEvents.forEach((event) => {
          const start = event.start.dateTime ? formatInTimeZone(parseISO(event.start.dateTime), 'Asia/Bangkok', 'HH:mm') : 'ทั้งวัน';
          calendarData += `- ${event.summary} [${start}]\n`;
        });
      }
    }
  } catch (error) {
    console.error('Calendar error in summary:', error.message);
  }

  const taskList = todayTasks.map(t => `- ${t.title}${t.time ? ` [${t.time}]` : ''}`).join('\n');
  return { taskList, calendarData };
}

async function replySummary(replyToken) {
  const { taskList, calendarData } = await getDailySummaryData();
  
  if (genAI) {
    const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
    const prompt = `คุณคือเลขาส่วนตัวผู้หญิงที่แสนดีและเก่งกาจ
ข้อมูลงานวันนี้:
งานในเครื่อง:
${taskList || 'ไม่มีงานค้าง'}

ตารางนัดใน Google Calendar:
${calendarData || 'ไม่มีนัดหมาย'}

ภารกิจของคุณ:
1. สรุปรายการทั้งหมดให้น่าอ่าน สไตล์เลขาส่วนตัวผู้หญิงที่สุภาพ อบอุ่น และเป็นกันเอง
2. วิเคราะห์นัดหมายและ "เตรียมการประชุม" หรือกิจกรรมนั้นๆ ให้เจ้านาย
3. ลงท้ายด้วย "ค่ะ" หรือ "คะ" ทุกครั้ง ห้ามใช้ "ครับ"
ตอบเป็นภาษาไทยที่กระชับแต่ครบถ้วน`;

    try {
      const result = await model.generateContent(prompt);
      const response = await result.response;
      return client.replyMessage({
        replyToken: replyToken,
        messages: [{ type: 'text', text: response.text() }]
      });
    } catch (error) {
      console.error('AI Summary Error:', error.message);
    }
  }

  let msg = `\n[เลขา] รายการสรุปวันนี้ค่ะ:\n${taskList || '- ไม่มีงานค้างนะคะ'}\n`;
  if (calendarData) msg += `\n📅 Google Calendar:\n${calendarData}`;
  return client.replyMessage({ replyToken, messages: [{ type: 'text', text: msg }] });
}

// CRON: Morning Summary at 08:00 AM (Asia/Bangkok)
cron.schedule('0 8 * * *', async () => {
  console.log('[CRON]: Running morning summary at 08:00');
  const { taskList, calendarData } = await getDailySummaryData();
  
  let finalMessage = '';
  if (genAI) {
    const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
    const prompt = `คุณคือเลขาส่วนตัวผู้หญิง ทักทายเจ้านายตอนเช้า 08:00 น. และสรุปงานวันนี้ให้ไพเราะ (ลงท้าย ค่ะ/คะ)
งานในเครื่อง: ${taskList || 'ไม่มี'}
นัดในปฏิทิน: ${calendarData || 'ไม่มี'}`;
    try {
      const result = await model.generateContent(prompt);
      const response = await result.response;
      finalMessage = response.text();
    } catch (e) {
      finalMessage = `อรุณสวัสดิ์ค่ะเจ้านาย! วันนี้มีรายการดังนี้ค่ะ:\n${taskList}\n${calendarData}`;
    }
  } else {
    finalMessage = `อรุณสวัสดิ์ค่ะเจ้านาย! สรุปงานวันนี้ค่ะ:\n${taskList}\n${calendarData}`;
  }

  await client.pushMessage({
    to: config.userId,
    messages: [{ type: 'text', text: finalMessage }]
  });
}, {
  timezone: "Asia/Bangkok"
});

// CRON: Pre-event Reminder (every 1 minute)
cron.schedule('* * * * *', async () => {
  try {
    const config = getConfig();
    if (!config || !config.googleTokens) return;

    const events = await listUpcomingEvents();
    const now = new Date();

    for (const event of events) {
      if (!event.start.dateTime) continue; // Skip all-day events

      const startTime = parseISO(event.start.dateTime);
      const diffMinutes = differenceInMinutes(startTime, now);

      // Notify if event starts in 14-16 minutes and hasn't been notified yet
      if (diffMinutes > 0 && diffMinutes <= 15 && !notifiedEvents.has(event.id)) {
        console.log(`[CRON]: Sending reminder for event: ${event.summary}`);
        
        let reminderText = `🔔 อีก 15 นาทีจะมีนัด: ${event.summary} นะคะ`;
        if (genAI) {
            const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
            const prompt = `คุณคือเลขาส่วนตัว แจ้งเตือนเจ้านายอย่างไพเราะว่าอีก 15 นาทีจะมีนัดเรื่อง "${event.summary}" และช่วยเตือนสั้นๆ ว่าควรเตรียมตัวยังไงดี (ลงท้าย ค่ะ/คะ)`;
            try {
                const result = await model.generateContent(prompt);
                const response = await result.response;
                reminderText = response.text();
            } catch(e) {}
        }

        await client.pushMessage({
          to: config.userId,
          messages: [{ type: 'text', text: reminderText }]
        });
        
        notifiedEvents.add(event.id);
        
        // Clean up old events from Set after 1 hour
        setTimeout(() => notifiedEvents.delete(event.id), 60 * 60 * 1000);
      }
    }
  } catch (error) {
    console.error('Reminder Cron Error:', error.message);
  }
}, {
  timezone: "Asia/Bangkok"
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
