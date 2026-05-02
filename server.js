require('dotenv').config();
const express = require('express');
const { middleware, messagingApi } = require('@line/bot-sdk');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { getConfig } = require('./lib/config');
const { listTasks } = require('./lib/storage');
const { listUpcomingEvents } = require('./lib/calendar');
const { isToday, parseISO, format } = require('date-fns');

const app = express();
const config = getConfig();

if (!config || !config.channelAccessToken || !config.channelSecret) {
  console.error('Missing LINE configuration. Please ensure channelAccessToken and channelSecret are set.');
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

app.post('/webhook', middleware(lineConfig), (req, res) => {
  console.log('Webhook received!');
  Promise.all(req.body.events.map(handleEvent))
    .then((result) => res.json(result))
    .catch((err) => {
      console.error(err);
      res.status(500).end();
    });
});

async function handleEvent(event) {
  if (event.type !== 'message' || event.message.type !== 'text') {
    return Promise.resolve(null);
  }

  const userMessage = event.message.text.trim();

  if (userMessage === 'วันนี้มีอะไร' || userMessage.toLowerCase() === 'today' || userMessage === 'ตารางวันนี้' || userMessage.includes('มีอะไรบ้าง')) {
    return replySummary(event.replyToken);
  }

  // Fallback to AI for general chat
  if (genAI) {
    return replyWithAI(event.replyToken, userMessage);
  }

  return client.replyMessage({
    replyToken: event.replyToken,
    messages: [{ type: 'text', text: 'สวัสดีค่ะ! พิมพ์ "วันนี้มีอะไร" เพื่อดูตารางงานนะคะ' }]
  });
}

async function replySummary(replyToken) {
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
          const start = event.start.dateTime ? format(parseISO(event.start.dateTime), 'HH:mm') : 'ทั้งวัน';
          calendarData += `- ${event.summary} [${start}]\n`;
        });
      }
    }
  } catch (error) {
    console.error('Calendar error:', error.message);
  }

  const taskList = todayTasks.map(t => `- ${t.title}${t.time ? ` [${t.time}]` : ''}`).join('\n');
  
  if (genAI) {
    // Use the verified working model name: gemini-flash-latest
    const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
    const prompt = `คุณคือเลขาส่วนตัวผู้หญิงที่แสนดีและเก่งกาจ
ข้อมูลงานวันนี้:
งานในเครื่อง:
${taskList || 'ไม่มีงานค้าง'}

ตารางนัดใน Google Calendar:
${calendarData || 'ไม่มีนัดหมาย'}

ภารกิจของคุณ:
1. สรุปรายการทั้งหมดให้น่าอ่าน สไตล์เลขาส่วนตัวผู้หญิงที่สุภาพ อบอุ่น และเป็นกันเอง
2. สำหรับนัดหมายใน Calendar ให้ช่วยวิเคราะห์และ "เตรียมการประชุม" หรือเตรียมตัวสำหรับกิจกรรมนั้นๆ เช่น ต้องเตรียมเอกสารอะไร, ควรเตรียมหัวข้ออะไรไปคุย, หรือการเดินทาง
3. ให้กำลังใจเจ้านายสำหรับวันเริ่มต้นวันใหม่
4. **สำคัญมาก**: ต้องพูดจาไพเราะแบบผู้หญิง ลงท้ายด้วย "ค่ะ" หรือ "คะ" (สำหรับคำถาม) ทุกครั้ง ห้ามใช้ "ครับ" โดยเด็ดขาด

ตอบเป็นภาษาไทยที่กระชับแต่ครบถ้วน`;

    try {
      const result = await model.generateContent(prompt);
      const response = await result.response;
      return client.replyMessage({
        replyToken: replyToken,
        messages: [{ type: 'text', text: response.text() }]
      });
    } catch (error) {
      console.error('AI Error:', error.message);
    }
  }

  return sendBasicSummary(replyToken, taskList, calendarData);
}

async function sendBasicSummary(replyToken, taskList, calendarData) {
  let fallbackMessage = `\n[เลขา] รายการสิ่งที่ต้องทำวันนี้ค่ะ:\n${taskList || '- ไม่มีงานค้างนะคะ'}\n`;
  if (calendarData) fallbackMessage += `\n📅 Google Calendar:\n${calendarData}`;
  
  return client.replyMessage({
    replyToken: replyToken,
    messages: [{ type: 'text', text: fallbackMessage }]
  });
}

async function replyWithAI(replyToken, userMessage) {
  if (!genAI) return;
  
  // Use the verified working model name: gemini-flash-latest
  const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
  try {
    const result = await model.generateContent(`คุณคือเลขาส่วนตัวผู้หญิงที่สุภาพและเก่งกาจ ตอบคำถามต่อไปนี้จากเจ้านายด้วยสำเนียงผู้หญิง (ลงท้ายด้วย ค่ะ/คะ): ${userMessage}`);
    const response = await result.response;
    return client.replyMessage({
      replyToken: replyToken,
      messages: [{ type: 'text', text: response.text() }]
    });
  } catch (error) {
    console.error('AI Chat Error:', error.message);
    return client.replyMessage({
      replyToken: replyToken,
      messages: [{ type: 'text', text: 'ขออภัยค่ะเจ้านาย เลขามึนไปนิดนึง ลองใหม่อีกทีนะคะ' }]
    });
  }
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
