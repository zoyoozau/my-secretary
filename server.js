require('dotenv').config();
const express = require('express');
const { middleware, messagingApi } = require('@line/bot-sdk');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const cron = require('node-cron');
const { getConfig } = require('./lib/config');
const { listTasks } = require('./lib/storage');
const { listUpcomingEvents, createEvent } = require('./lib/calendar');
const { addNotionTask, listPendingNotionTasks } = require('./lib/notion');
const { isToday, parseISO, format, differenceInMinutes } = require('date-fns');
const { formatInTimeZone } = require('date-fns-tz');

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
  const { taskList, notionTaskList, calendarData } = await getDailySummaryData();
  
  if (genAI) {
    const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
    const prompt = `คุณคือเลขาส่วนตัวผู้หญิงที่แสนดีและเก่งกาจ
ข้อมูลงานวันนี้:
งานในเครื่อง:
${taskList || 'ไม่มี'}

งานค้างใน Notion (งานออกแบบ/โปรเจค):
${notionTaskList || 'ไม่มี'}

ตารางนัดใน Google Calendar:
${calendarData || 'ไม่มีนัดหมาย'}

ภารกิจของคุณ:
1. สรุปรายการทั้งหมดให้น่าอ่าน สไตล์เลขาส่วนตัวผู้หญิงที่สุภาพ อบอุ่น และเป็นกันเอง
2. วิเคราะห์งานใน Notion และนัดหมายใน Calendar เพื่อแนะนำการเตรียมตัว
3. ลงท้ายด้วย "ค่ะ" หรือ "คะ" ทุกครั้ง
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

  let msg = `\n[เลขา] รายการสรุปวันนี้ค่ะ:\n${taskList || notionTaskList ? (taskList + '\n' + notionTaskList) : '- ไม่มีงานค้างนะคะ'}\n`;
  if (calendarData) msg += `\n📅 Google Calendar:\n${calendarData}`;
  return client.replyMessage({ replyToken, messages: [{ type: 'text', text: msg }] });
}

const tools = {
  create_calendar_event: async ({ summary, startTime, endTime }) => {
    console.log(`[TOOL]: Creating event: "${summary}"`);
    try {
      const event = await createEvent(summary, startTime, endTime);
      return { success: true, eventLink: event.htmlLink };
    } catch (error) {
      return { success: false, error: error.message };
    }
  },
  add_notion_task: async ({ title, description, priority }) => {
    console.log(`[TOOL]: Adding Notion task: "${title}"`);
    try {
      const result = await addNotionTask(title, description, priority);
      return { success: true, url: result.url };
    } catch (error) {
      return { success: false, error: error.message };
    }
  },
  list_pending_notion_tasks: async () => {
    console.log(`[TOOL]: Listing pending Notion tasks`);
    try {
      const tasks = await listPendingNotionTasks();
      return { success: true, tasks };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }
};

async function replyWithAI(replyToken, userMessage) {
  if (!genAI) return;
  
  const model = genAI.getGenerativeModel({ 
    model: "gemini-flash-latest",
    tools: [{
        functionDeclarations: [
          {
            name: "create_calendar_event",
            description: "สร้างนัดหมายใหม่ลงใน Google Calendar",
            parameters: {
              type: "OBJECT",
              properties: {
                summary: { type: "STRING", description: "หัวข้อนัดหมาย" },
                startTime: { type: "STRING", description: "เวลาเริ่ม (ISO 8601 with +07:00)" },
                endTime: { type: "STRING", description: "เวลาจบ (ISO 8601 with +07:00)" },
              },
              required: ["summary", "startTime", "endTime"],
            },
          },
          {
            name: "add_notion_task",
            description: "เพิ่มงานใหม่หรือโปรเจคใหม่ลงใน Notion",
            parameters: {
              type: "OBJECT",
              properties: {
                title: { type: "STRING", description: "ชื่อหัวข้องาน" },
                description: { type: "STRING", description: "รายละเอียดงาน" },
                priority: { type: "STRING", enum: ["Low", "Medium", "High"], description: "ระดับความสำคัญ" },
              },
              required: ["title"],
            },
          },
          {
            name: "list_pending_notion_tasks",
            description: "ดูรายการงานค้างหรืองานทั้งหมดที่ยังทำไม่เสร็จใน Notion",
            parameters: { type: "OBJECT", properties: {} },
          }
        ],
    }],
  });

  const chat = model.startChat();
  
  try {
    const now = new Date();
    const bangkokTime = formatInTimeZone(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    const prompt = `คุณคือเลขาส่วนตัวผู้หญิงที่สุภาพ ตอบด้วยค่ะ/คะ
ความสามารถ:
1. เพิ่มนัดหมาย Google Calendar (ใช้ create_calendar_event)
2. เพิ่มงานค้าง/โปรเจค/งานออกแบบ ลง Notion (ใช้ add_notion_task)
3. ดูรายการงานค้างทั้งหมดใน Notion (ใช้ list_pending_notion_tasks) - ใช้ตัวนี้เมื่อเจ้านายถามว่า "มีงานอะไรค้างไหม" หรือ "ขอดูรายการงานใน Notion"

เวลาปัจจุบัน: ${bangkokTime} (GMT+7)
คำถาม: ${userMessage}`;

    let result = await chat.sendMessage(prompt);
    let response = await result.response;
    let call = response.functionCalls()?.[0];

    if (call) {
      console.log(`[AI]: Decided to call function: ${call.name}`);
      const toolResponse = await tools[call.name](call.args);
      result = await chat.sendMessage([{ functionResponse: { name: call.name, response: toolResponse } }]);
      response = await result.response;
    }

    return client.replyMessage({ replyToken, messages: [{ type: 'text', text: response.text() }] });
  } catch (error) {
    console.error('AI Chat Error:', error.message);
    return client.replyMessage({ replyToken, messages: [{ type: 'text', text: 'ขออภัยค่ะเจ้านาย เลขามึนไปนิดนึง ลองใหม่อีกทีนะคะ' }] });
  }
}

// CRON jobs
cron.schedule('0 8 * * *', async () => {
  console.log('[CRON]: Running morning summary');
  const { taskList, notionTaskList, calendarData } = await getDailySummaryData();
  const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
  const prompt = `คุณคือเลขาส่วนตัวผู้หญิง ทักทายเจ้านายตอนเช้า 08:00 น. และสรุปงานวันนี้ให้ไพเราะ (ลงท้าย ค่ะ/คะ)
งานในเครื่อง: ${taskList || 'ไม่มี'}
งาน Notion: ${notionTaskList || 'ไม่มี'}
นัดในปฏิทิน: ${calendarData || 'ไม่มี'}`;
  try {
    const result = await model.generateContent(prompt);
    const response = await result.response;
    await client.pushMessage({ to: config.userId, messages: [{ type: 'text', text: response.text() }] });
  } catch (e) {
    await client.pushMessage({ to: config.userId, messages: [{ type: 'text', text: `อรุณสวัสดิ์ค่ะ! สรุปงานวันนี้ค่ะ:\n${taskList}\n${notionTaskList}\n${calendarData}` }] });
  }
}, { timezone: "Asia/Bangkok" });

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
        if (genAI) {
            const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
            const prompt = `คุณคือเลขาส่วนตัว แจ้งเตือนเจ้านายอย่างไพเราะว่าอีก 15 นาทีจะมีนัดเรื่อง "${event.summary}" และช่วยเตือนสั้นๆ ว่าควรเตรียมตัวยังไงดี (ลงท้าย ค่ะ/คะ)`;
            try {
                const result = await model.generateContent(prompt);
                const response = await result.response;
                reminderText = response.text();
            } catch(e) {}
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
