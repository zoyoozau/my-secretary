require('dotenv').config();
const express = require('express');
const { middleware, messagingApi } = require('@line/bot-sdk');
const cron = require('node-cron');
const { getConfig } = require('./lib/config');
const { listTasks } = require('./lib/storage');
const { listUpcomingEvents, createEvent } = require('./lib/calendar');
const { addNotionTask, listPendingNotionTasks, updateNotionTask, deleteNotionTask } = require('./lib/notion');
const { isToday, parseISO, format, differenceInMinutes } = require('date-fns');
const { formatInTimeZone } = require('date-fns-tz');
const axios = require('axios');

const app = express();
const config = getConfig();

if (!config || !config.channelAccessToken || !config.channelSecret || !config.userId) {
  console.error('Missing LINE configuration (Token, Secret, or User ID).');
  process.exit(1);
}

async function callGroq(prompt, systemInstruction = "") {
  if (!config.groqApiKey) return null;
  try {
    const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
      model: "llama-3.3-70b-versatile",
      messages: [
        { role: "system", content: systemInstruction },
        { role: "user", content: prompt }
      ],
      temperature: 0.7,
    }, {
      headers: {
        'Authorization': `Bearer ${config.groqApiKey}`,
        'Content-Type': 'application/json'
      }
    });
    return response.data.choices[0].message.content;
  } catch (error) {
    console.error('Groq AI Error:', error.response ? error.response.data : error.message);
    return null;
  }
}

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
  // Respond 200 OK to LINE immediately to avoid timeouts
  res.sendStatus(200);

  // Process events in background
  req.body.events.forEach(event => {
    handleEvent(event).catch(err => {
      console.error('Error handling event:', err);
    });
  });
});

async function handleEvent(event) {
  if (event.type !== 'message' || event.message.type !== 'text') {
    return;
  }

  const userMessage = event.message.text.trim();
  console.log(`[USER]: ${userMessage}`);

  const summaryKeywords = ['วันนี้มีอะไร', 'มีนัดอะไร', 'งานวันนี้', 'มีงานอะไร', 'มีอะไรบ้าง', 'ตารางวันนี้', 'today', 'งานค้าง'];
  if (summaryKeywords.some(k => userMessage.includes(k))) {
    return replySummary(event.replyToken);
  }

  return replyWithAI(event.replyToken, userMessage);
}

async function getDailySummaryData() {
  const localTasks = listTasks().filter(t => !t.completed);
  
  // Fetch from Notion
  let notionTasks = [];
  try {
    if (config.notionApiKey && config.notionDatabaseId) {
      notionTasks = await listPendingNotionTasks();
    }
  } catch (e) {
    console.error('Notion summary error:', e.message);
  }

  let calendarData = '';
  try {
    if (config.googleTokens) {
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
    console.error('Calendar summary error:', error.message);
  }

  const taskList = localTasks.map(t => `- ${t.title}${t.time ? ` [${t.time}]` : ''}`).join('\n');
  const notionTaskList = notionTasks.map(t => `- [${t.priority}] ${t.title}`).join('\n');

  return { taskList, notionTaskList, calendarData };
}

async function replySummary(replyToken) {
  const data = await getDailySummaryData();
  const { taskList, notionTaskList, calendarData } = data;
  
  const systemInstruction = "คุณคือเลขาส่วนตัวผู้หญิง (เลขาหมู) สุภาพ กระชับ ใจดี ตอบเป็นภาษาไทยและลงท้ายด้วย ค่ะ/คะ เสมอ";
  const prompt = `ข้อมูลงานวันนี้:
งานในเครื่อง: ${taskList || 'ไม่มี'}
งาน Notion: ${notionTaskList || 'ไม่มี'}
ปฏิทิน: ${calendarData || 'ไม่มีนัด'}

ภารกิจ:
1. สรุปรายการแบบ "สั้น กระชับ ได้ใจความ" (ใช้ Bullet points)
2. สำหรับ "ทุกรายการ" ให้เสนอ "ไอเดียเตรียมตัวสั้นๆ" (บรรทัดเดียวจบ)
3. ใช้ Emoji ให้สวยงาม`;

  const responseText = await callGroq(prompt, systemInstruction);

  if (responseText) {
    return client.replyMessage({
      replyToken: replyToken,
      messages: [{ type: 'text', text: responseText }]
    });
  }

  let msg = `\n[เลขาหมู] รายการสรุปวันนี้ค่ะ:\n${taskList || notionTaskList ? (taskList + '\n' + notionTaskList) : '- ไม่มีงานค้างนะคะ'}\n`;
  if (calendarData) msg += `\n📅 Google Calendar:\n${calendarData}`;
  return client.replyMessage({ replyToken, messages: [{ type: 'text', text: msg }] });
}

// Simple reply using Groq
async function replyWithAI(replyToken, userMessage) {
  const systemInstruction = "คุณคือเลขาส่วนตัวผู้หญิงชื่อ 'เลขาหมู' สุภาพ เป็นกันเอง ตอบสั้น กระชับ ลงท้าย ค่ะ/คะ เสมอ ห้ามใช้ 'ครับ' หากเจ้านายสั่งงาน ให้บอกว่า 'รับทราบค่ะ' (ฟีเจอร์จดบันทึกกำลังปรับปรุงชั่วคราวค่ะ)";
  
  const responseText = await callGroq(userMessage, systemInstruction);
  
  if (responseText) {
    return client.replyMessage({ 
      replyToken, 
      messages: [{ type: 'text', text: responseText }] 
    });
  }

  await client.replyMessage({ 
    replyToken, 
    messages: [{ type: 'text', text: 'ขออภัยค่ะเจ้านาย เลขามึนไปนิดนึง ลองใหม่อีกทีนะคะ' }] 
  });
}

// Helper for proactive sending
async function sendPushSummary() {
  const { taskList, notionTaskList, calendarData } = await getDailySummaryData();
  let summaryText = '';
  const systemInstruction = "คุณคือเลขาส่วนตัวผู้หญิง (เลขาหมู) สรุปงานวันนี้แบบสั้น กระชับ สวยงาม (ใช้ Emoji)\n- สรุปงานวันนี้ (เครื่อง, Notion, Calendar)\n- ทุกรายการต้องมี 'ไอเดียเตรียมตัวสั้นๆ' (1 บรรทัด)\n- ลงท้าย ค่ะ/คะ";
  const prompt = `งาน: ${taskList}, Notion: ${notionTaskList}, ปฏิทิน: ${calendarData}`;

  summaryText = await callGroq(prompt, systemInstruction);

  if (!summaryText) {
    summaryText = `อรุณสวัสดิ์ค่ะเจ้านาย! วันนี้มีรายการดังนี้ค่ะ:\n${taskList}\n${notionTaskList}\n${calendarData}`;
  }

  await client.pushMessage({ to: config.userId, messages: [{ type: 'text', text: summaryText }] });
}

app.get('/ping', (req, res) => {
  res.send('pong');
});

app.get('/trigger-summary', async (req, res) => {
  console.log('--- Triggering Summary from External Request ---');
  try {
    await sendPushSummary();
    res.send('Summary sent successfully');
  } catch (error) {
    console.error('Trigger Error:', error.message);
    res.status(500).send(error.message);
  }
});

// CRON: 08:00 AM Summary
cron.schedule('0 8 * * *', async () => {
  console.log('Running 08:00 AM Cron');
  await sendPushSummary();
}, { timezone: "Asia/Bangkok" });

// CRON: 15-min Reminder
cron.schedule('* * * * *', async () => {
  try {
    const config = getConfig();
    if (!config || !config.googleTokens) return;
    const events = await listUpcomingEvents();
    const now = new Date();
    for (const event of events) {
      if (!event.start.dateTime) continue;
      const startTime = parseISO(event.start.dateTime);
      const diffMinutes = differenceInMinutes(startTime, now);
      if (diffMinutes > 0 && diffMinutes <= 15 && !notifiedEvents.has(event.id)) {
        let reminderText = `🔔 อีก 15 นาทีจะมีนัด: ${event.summary} นะคะ`;
        const systemInstruction = "คุณคือเลขาส่วนตัว แจ้งเตือนสั้นๆ พร้อมเสนอไอเดียเตรียมตัว 1 ประโยค (ลงท้าย ค่ะ/คะ)";
        const prompt = `แจ้งเตือนว่าอีก 15 นาทีจะมีนัดเรื่อง "${event.summary}"`;

        const groqReminder = await callGroq(prompt, systemInstruction);
        if (groqReminder) {
            reminderText = groqReminder;
        }
        await client.pushMessage({ to: config.userId, messages: [{ type: 'text', text: reminderText }] });
        notifiedEvents.add(event.id);
        setTimeout(() => notifiedEvents.delete(event.id), 60 * 60 * 1000);
      }
    }
  } catch (error) {
    console.error('Reminder Cron Error:', error.message);
  }
}, { timezone: "Asia/Bangkok" });

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
