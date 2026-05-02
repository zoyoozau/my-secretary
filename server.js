require('dotenv').config();
const express = require('express');
const { middleware, messagingApi } = require('@line/bot-sdk');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { getConfig } = require('./lib/config');
const { listTasks } = require('./lib/storage');
const { listUpcomingEvents, createEvent } = require('./lib/calendar');
const { isToday, parseISO, format } = require('date-fns');
const { formatInTimeZone } = require('date-fns-tz');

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
    console.log('[BOT]: Handling summary request');
    return replySummary(event.replyToken);
  }

  // Fallback to AI for general chat and tools
  if (genAI) {
    console.log('[BOT]: Passing message to AI');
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
      console.error('AI Summary Error:', error.message);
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

const calendarTools = {
  create_calendar_event: async ({ summary, startTime, endTime }) => {
    console.log(`[TOOL]: Creating event: "${summary}" from ${startTime} to ${endTime}`);
    try {
      const event = await createEvent(summary, startTime, endTime);
      console.log('[TOOL]: Success! Event link:', event.htmlLink);
      return { success: true, eventLink: event.htmlLink };
    } catch (error) {
      console.error('[TOOL]: Error creating event:', error.message);
      return { success: false, error: error.message };
    }
  }
};

async function replyWithAI(replyToken, userMessage) {
  if (!genAI) return;
  
  const model = genAI.getGenerativeModel({ 
    model: "gemini-flash-latest",
    tools: [
      {
        functionDeclarations: [
          {
            name: "create_calendar_event",
            description: "สร้างนัดหมายใหม่ลงใน Google Calendar",
            parameters: {
              type: "OBJECT",
              properties: {
                summary: { type: "STRING", description: "หัวข้อนัดหมาย" },
                startTime: { type: "STRING", description: "เวลาเริ่ม (ISO 8601 format, e.g., 2026-05-02T10:00:00+07:00)" },
                endTime: { type: "STRING", description: "เวลาจบ (ISO 8601 format)" },
              },
              required: ["summary", "startTime", "endTime"],
            },
          },
        ],
      },
    ],
  });

  const chat = model.startChat();
  
  try {
    const now = new Date();
    const bangkokTime = formatInTimeZone(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    const bangkokDay = formatInTimeZone(now, 'Asia/Bangkok', 'EEEE');

    const prompt = `คุณคือเลขาส่วนตัวผู้หญิงที่สุภาพและเก่งกาจ ตอบคำถามเจ้านายด้วยสำเนียงผู้หญิง (ลงท้ายด้วย ค่ะ/คะ)
หากเจ้านายสั่งให้เพิ่มนัดหมาย บันทึกงาน หรือจดตารางงาน ให้ใช้เครื่องมือ create_calendar_event ทันที

ข้อมูลเวลาปัจจุบันในประเทศไทย (GMT+7):
- วันนี้คือวัน: ${bangkokDay}
- วันที่: ${bangkokTime.split(' ')[0]}
- เวลาปัจจุบัน: ${bangkokTime.split(' ')[1]}

**ข้อกำหนดเรื่องเวลา (สำคัญมาก)**:
- เจ้านายอยู่ในเขตเวลา Asia/Bangkok (GMT+7)
- เมื่อใช้ create_calendar_event ให้ระบุเวลา startTime และ endTime เป็น ISO 8601 ที่มี offset +07:00 เสมอ (เช่น 2026-05-03T15:00:00+07:00)

คำถามจากเจ้านาย: ${userMessage}`;

    let result = await chat.sendMessage(prompt);
    let response = await result.response;
    const call = response.functionCalls()?.[0];

    if (call) {
      console.log(`[AI]: Decided to call function: ${call.name} with args: ${JSON.stringify(call.args)}`);
      const toolResponse = await calendarTools[call.name](call.args);
      
      console.log('[AI]: Sending tool response back to model');
      result = await chat.sendMessage([
        {
          functionResponse: {
            name: call.name,
            response: toolResponse,
          },
        },
      ]);
      response = await result.response;
    }

    console.log(`[AI Response]: ${response.text()}`);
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
