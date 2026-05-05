require('dotenv').config();
const express = require('express');
const { middleware, messagingApi } = require('@line/bot-sdk');
const { GoogleGenerativeAI } = require('@google/generative-ai');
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

// Initialize AI
const genAI = config.geminiApiKey ? new GoogleGenerativeAI(config.geminiApiKey) : null;

async function callGroq(prompt, systemInstruction = "") {
  if (!config.groqApiKey) return null;
  try {
    const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
      model: "llama-3.1-70b-versatile",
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

  if (genAI) {
    return replyWithAI(event.replyToken, userMessage);
  }

  await client.replyMessage({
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

  let responseText = "";

  if (genAI) {
    try {
      const model = genAI.getGenerativeModel({ 
        model: "gemini-1.5-flash-latest",
        systemInstruction: systemInstruction
      });
      const result = await model.generateContent(prompt);
      const response = await result.response;
      responseText = response.text();
    } catch (error) {
      console.error('Gemini Summary Error:', error.message);
      // Fallback to Groq
      responseText = await callGroq(prompt, systemInstruction);
    }
  } else {
    responseText = await callGroq(prompt, systemInstruction);
  }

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

const tools = {
  create_calendar_event: async (args) => {
    try {
      const { summary, startTime, endTime } = args;
      const event = await createEvent(summary, startTime, endTime);
      return { success: true, eventLink: event.htmlLink };
    } catch (error) {
      return { success: false, error: error.message };
    }
  },
  list_calendar_events: async () => {
    try {
      const events = await listUpcomingEvents();
      const simplified = events.map(e => ({
        summary: e.summary,
        start: e.start.dateTime || e.start.date,
        end: e.end.dateTime || e.end.date
      }));
      return { success: true, events: simplified };
    } catch (error) {
      return { success: false, error: error.message };
    }
  },
  add_notion_task: async (args) => {
    try {
      const { title, description, priority } = args;
      const result = await addNotionTask(title, description, priority);
      return { success: true, url: result.url };
    } catch (error) {
      return { success: false, error: error.message };
    }
  },
  list_pending_notion_tasks: async () => {
    try {
      const tasks = await listPendingNotionTasks();
      return { success: true, tasks };
    } catch (error) {
      return { success: false, error: error.message };
    }
  },
  update_notion_task: async (args) => {
    try {
      const { pageId, status } = args;
      await updateNotionTask(pageId, status);
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  },
  delete_notion_task: async (args) => {
    try {
      const { pageId } = args;
      await deleteNotionTask(pageId);
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }
};

async function replyWithAI(replyToken, userMessage) {
  const systemInstruction = "คุณคือเลขาส่วนตัวผู้หญิงชื่อ 'เลขาหมู' สุภาพ เป็นกันเอง ตอบสั้น กระชับ ลงท้าย ค่ะ/คะ เสมอ ห้ามใช้ 'ครับ' ความสามารถ: จัดการ Google Calendar และ Notion ได้ผ่านเครื่องมือที่กำหนดให้ หากมีนัดหมายหรืองานค้าง ต้องเสนอไอเดียเตรียมตัวสั้นๆ เสมอ";
  
  if (genAI) {
    const model = genAI.getGenerativeModel({ 
      model: "gemini-1.5-flash-latest",
      systemInstruction: systemInstruction,
      tools: [{
          functionDeclarations: [
            {
              name: "list_calendar_events",
              description: "ดูรายการนัดหมายที่กำลังจะมาถึงใน Google Calendar",
              parameters: { type: "OBJECT", properties: {} },
            },
            {
              name: "create_calendar_event",
              description: "สร้างนัดหมายใหม่ลงใน Google Calendar",
              parameters: {
                type: "OBJECT",
                properties: {
                  summary: { type: "STRING", description: "หัวข้อนัดหมาย" },
                  startTime: { type: "STRING", description: "เวลาเริ่ม (ISO 8601 with +07:00 เช่น 2024-05-04T10:00:00+07:00)" },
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
            },
            {
              name: "update_notion_task",
              description: "อัปเดตสถานะงานใน Notion (เช่น เปลี่ยนเป็น Done)",
              parameters: {
                type: "OBJECT",
                properties: {
                  pageId: { type: "STRING", description: "ID ของหน้าที่ต้องการอัปเดต" },
                  status: { type: "STRING", enum: ["To Do", "In Progress", "Done"], description: "สถานะใหม่" },
                },
                required: ["pageId", "status"],
              },
            },
            {
              name: "delete_notion_task",
              description: "ลบงานออกจาก Notion",
              parameters: {
                type: "OBJECT",
                properties: {
                  pageId: { type: "STRING", description: "ID ของหน้าที่ต้องการลบ" },
                },
                required: ["pageId"],
              }
            }
          ],
      }],
    });

    const chat = model.startChat();
    
    try {
      const now = new Date();
      const bangkokTime = formatInTimeZone(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
      const prompt = `เวลาปัจจุบัน: ${bangkokTime} (GMT+7)\nคำถามจากเจ้านาย: ${userMessage}`;

      let result = await chat.sendMessage(prompt);
      let response = await result.response;
      
      // Support up to 3 tool calls in a sequence
      for (let i = 0; i < 3; i++) {
        const calls = response.functionCalls();
        if (!calls || calls.length === 0) break;

        const toolResponses = await Promise.all(calls.map(async (call) => {
          console.log(`[TOOL CALL]: ${call.name}`, call.args);
          const output = await tools[call.name](call.args);
          return { functionResponse: { name: call.name, response: output } };
        }));

        result = await chat.sendMessage(toolResponses);
        response = await result.response;
      }

      return client.replyMessage({ 
        replyToken, 
        messages: [{ type: 'text', text: response.text() }] 
      });
    } catch (error) {
      console.error('Gemini Chat Error:', error.message);
    }
  }

  // Fallback to Groq (No tools support in simple fallback yet)
  const fallbackResponse = await callGroq(userMessage, systemInstruction);
  if (fallbackResponse) {
    return client.replyMessage({ 
      replyToken, 
      messages: [{ type: 'text', text: fallbackResponse }] 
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

  if (genAI) {
    try {
      const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
      const result = await model.generateContent(`${systemInstruction}\n\n${prompt}`);
      const response = await result.response;
      summaryText = response.text();
    } catch (e) {
      console.error('Push Summary Gemini Error:', e.message);
      summaryText = await callGroq(prompt, systemInstruction);
    }
  } else {
    summaryText = await callGroq(prompt, systemInstruction);
  }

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

        if (genAI) {
            try {
                const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
                const result = await model.generateContent(`${systemInstruction}\n\n${prompt}`);
                const response = await result.response;
                reminderText = response.text();
            } catch(e) {
                console.error('Reminder Gemini Error:', e.message);
                const fallback = await callGroq(prompt, systemInstruction);
                if (fallback) reminderText = fallback;
            }
        } else {
            const fallback = await callGroq(prompt, systemInstruction);
            if (fallback) reminderText = fallback;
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
