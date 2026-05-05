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

const groqTools = [
  {
    type: "function",
    function: {
      name: "list_calendar_events",
      description: "ดูรายการนัดหมายที่กำลังจะมาถึงใน Google Calendar",
      parameters: { type: "object", properties: {} },
    }
  },
  {
    type: "function",
    function: {
      name: "create_calendar_event",
      description: "สร้างนัดหมายใหม่ลงใน Google Calendar",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", description: "หัวข้อนัดหมาย" },
          startTime: { type: "string", description: "เวลาเริ่ม (ISO 8601 with +07:00 เช่น 2024-05-04T10:00:00+07:00)" },
          endTime: { type: "string", description: "เวลาจบ (ISO 8601 with +07:00)" },
        },
        required: ["summary", "startTime", "endTime"],
      },
    }
  },
  {
    type: "function",
    function: {
      name: "add_notion_task",
      description: "เพิ่มงานใหม่หรือโปรเจคใหม่ลงใน Notion",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "ชื่อหัวข้องาน" },
          description: { type: "string", description: "รายละเอียดงาน" },
          priority: { type: "string", enum: ["Low", "Medium", "High"], description: "ระดับความสำคัญ" },
        },
        required: ["title"],
      },
    }
  },
  {
    type: "function",
    function: {
      name: "list_pending_notion_tasks",
      description: "ดูรายการงานค้างหรืองานทั้งหมดที่ยังทำไม่เสร็จใน Notion",
      parameters: { type: "object", properties: {} },
    }
  },
  {
    type: "function",
    function: {
      name: "update_notion_task",
      description: "อัปเดตสถานะงานใน Notion (เช่น เปลี่ยนเป็น Done)",
      parameters: {
        type: "object",
        properties: {
          pageId: { type: "string", description: "ID ของหน้าที่ต้องการอัปเดต" },
          status: { type: "string", enum: ["To Do", "In Progress", "Done"], description: "สถานะใหม่" },
        },
        required: ["pageId", "status"],
      },
    }
  },
  {
    type: "function",
    function: {
      name: "delete_notion_task",
      description: "ลบงานออกจาก Notion",
      parameters: {
        type: "object",
        properties: {
          pageId: { type: "string", description: "ID ของหน้าที่ต้องการลบ" },
        },
        required: ["pageId"],
      },
    }
  }
];

const tools = {
  create_calendar_event: async (args) => {
    try {
      const { summary, startTime, endTime } = args;
      await createEvent(summary, startTime, endTime);
      return { success: true };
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

async function callGroq(prompt, systemInstruction = "", useTools = false) {
  if (!config.groqApiKey) {
    console.warn('[AI WARNING]: Groq API Key is missing.');
    return null;
  }
  
  console.log('--- AI INTERACTION START ---');
  console.log(`[PROMPT]: ${prompt}`);
  if (systemInstruction) console.log(`[SYSTEM]: ${systemInstruction}`);

  try {
    const messages = [
      { role: "system", content: systemInstruction },
      { role: "user", content: prompt }
    ];

    for (let i = 0; i < 5; i++) { // Support up to 5 rounds of tool calling
      const payload = {
        model: "llama-3.3-70b-versatile",
        messages: messages,
        temperature: 0.7,
      };

      if (useTools) {
        payload.tools = groqTools;
        payload.tool_choice = "auto";
      }

      const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', payload, {
        headers: { 'Authorization': `Bearer ${config.groqApiKey}`, 'Content-Type': 'application/json' }
      });

      const message = response.data.choices[0].message;
      messages.push(message);

      if (message.tool_calls && message.tool_calls.length > 0) {
        console.log(`[AI RESPONSE]: Detected ${message.tool_calls.length} tool calls (Round ${i+1})`);
        
        for (const toolCall of message.tool_calls) {
          const functionName = toolCall.function.name;
          const functionArgs = JSON.parse(toolCall.function.arguments);
          console.log(`[EXECUTE TOOL]: ${functionName}`, functionArgs);
          
          const result = await tools[functionName](functionArgs);
          console.log(`[TOOL RESULT]:`, result);

          messages.push({
            role: "tool",
            tool_call_id: toolCall.id,
            name: functionName,
            content: JSON.stringify(result)
          });
        }
        // Continue to the next round to let AI see tool results
      } else {
        // No more tool calls, return the content
        console.log(`[AI FINAL RESPONSE]: ${message.content}`);
        console.log('--- AI INTERACTION END ---');
        return message.content;
      }
    }
    
    console.warn('[AI WARNING]: Max tool call rounds reached.');
    return messages[messages.length - 1].content;
  } catch (error) {
    const errorDetail = error.response ? JSON.stringify(error.response.data) : error.message;
    console.error('[AI ERROR]:', errorDetail);
    console.log('--- AI INTERACTION FAILED ---');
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

const notifiedEvents = new Set();

app.post('/webhook', middleware(lineConfig), (req, res) => {
  res.sendStatus(200);
  req.body.events.forEach(event => {
    handleEvent(event).catch(err => console.error('Error handling event:', err));
  });
});

async function handleEvent(event) {
  if (event.type !== 'message' || event.message.type !== 'text') return;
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
  let notionTasks = [];
  try {
    if (config.notionApiKey && config.notionDatabaseId) notionTasks = await listPendingNotionTasks();
  } catch (e) {}

  let calendarData = '';
  try {
    if (config.googleTokens) {
      const events = await listUpcomingEvents();
      const todayEvents = events.filter(event => isToday(parseISO(event.start.dateTime || event.start.date)));
      if (todayEvents.length > 0) {
        todayEvents.forEach((event) => {
          const start = event.start.dateTime ? formatInTimeZone(parseISO(event.start.dateTime), 'Asia/Bangkok', 'HH:mm') : 'ทั้งวัน';
          calendarData += `- ${event.summary} [${start}]\n`;
        });
      }
    }
  } catch (error) {}

  // Include description for AI to provide better preparation ideas
  const taskList = localTasks.map(t => `- ${t.title}${t.time ? ` [${t.time}]` : ''}${t.description ? ` (รายละเอียด: ${t.description})` : ''}`).join('\n');
  const notionTaskList = notionTasks.map(t => `- [${t.priority}] ${t.title}${t.description ? ` (รายละเอียด: ${t.description})` : ''}`).join('\n');
  return { taskList, notionTaskList, calendarData };
}

async function replySummary(replyToken) {
  const data = await getDailySummaryData();
  const { taskList, notionTaskList, calendarData } = data;
  const systemInstruction = "คุณคือเลขาส่วนตัวผู้หญิง (เลขาหมู) สุภาพ กระชับ ใจดี ตอบเป็นภาษาไทยและลงท้ายด้วย ค่ะ/คะ เสมอ";
  const prompt = `ข้อมูลปัจจุบัน:
งานในเครื่อง: ${taskList || 'ไม่มี'}
งาน Notion: ${notionTaskList || 'ไม่มี'}
นัดหมายปฏิทินวันนี้: ${calendarData || 'ไม่มีนัด'}

ภารกิจ:
1. สรุปเฉพาะ "งานค้าง" (จากเครื่องและ Notion)
2. **ห้าม** แสดงข้อความว่า "ไม่มีงาน..." หรือ "ไม่มีงานในเครื่อง" ถ้าส่วนนั้นไม่มีงานให้ข้ามไปเลย
3. สำหรับ "ทุกรายการงานค้าง" ให้เสนอ "ไอเดียเตรียมตัวสั้นๆ" โดยต้องวิเคราะห์จาก "รายละเอียดของงาน" ที่ให้มาด้วย เพื่อให้คำแนะนำที่เจาะจงและเป็นประโยชน์จริง (บรรทัดเดียวจบ)
4. สำหรับ "นัดหมายจากปฏิทิน" ให้แยกหัวข้อ "📅 นัดหมายวันนี้" ไว้ท้ายสุด และไม่ต้องเสนอไอเดียเตรียมตัวสำหรับนัดหมาย (เว้นแต่เจ้านายจะถามถึงนัดหมายโดยตรง)
5. ใช้ Emoji ให้สวยงามและดูสบายตา`;

  const responseText = await callGroq(prompt, systemInstruction);
  if (responseText) return client.replyMessage({ replyToken, messages: [{ type: 'text', text: responseText }] });
  
  let msg = `\n[เลขาหมู] รายการสรุปวันนี้ค่ะ:\n${taskList || notionTaskList ? (taskList + '\n' + notionTaskList) : '- ไม่มีงานค้างนะคะ'}\n`;
  if (calendarData) msg += `\n📅 Google Calendar:\n${calendarData}`;
  return client.replyMessage({ replyToken, messages: [{ type: 'text', text: msg }] });
}

async function replyWithAI(replyToken, userMessage) {
  const now = new Date();
  const bangkokTime = formatInTimeZone(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  const systemInstruction = `คุณคือเลขาส่วนตัวผู้หญิงชื่อ 'เลขาหมู' สุภาพ เป็นกันเอง ตอบสั้น กระชับ ลงท้าย ค่ะ/คะ เสมอ ห้ามใช้ 'ครับ' 
ความสามารถ: จัดการ Google Calendar และ Notion ได้ผ่านเครื่องมือที่กำหนดให้
เงื่อนไขสำคัญ:
1. หากมีนัดหมายหรืองานค้าง ต้องเสนอไอเดียเตรียมตัวสั้นๆ เสมอ
2. หากต้องการอัปเดตหรือลบงานใน Notion แต่ยังไม่มี pageId ให้เรียกใช้ list_pending_notion_tasks เพื่อดูรายการและ ID ที่ถูกต้องก่อนเสมอ ห้ามเดา ID เองเด็ดขาด
3. หากเจ้านายบอกว่างานซ้ำกัน ให้ดึงรายการมาดู แล้วลบอันที่ซ้ำออกให้เหลือเพียงอันเดียวที่ข้อมูลครบที่สุด
เวลาปัจจุบัน: ${bangkokTime} (GMT+7)`;

  const responseText = await callGroq(userMessage, systemInstruction, true);
  if (responseText) return client.replyMessage({ replyToken, messages: [{ type: 'text', text: responseText }] });
  await client.replyMessage({ replyToken, messages: [{ type: 'text', text: 'ขออภัยค่ะเจ้านาย เลขามึนไปนิดนึง ลองใหม่อีกทีนะคะ' }] });
}

async function sendPushSummary() {
  const { taskList, notionTaskList, calendarData } = await getDailySummaryData();
  const systemInstruction = "คุณคือเลขาส่วนตัวผู้หญิง (เลขาหมู) สรุปงานวันนี้แบบสั้น กระชับ สวยงาม (ใช้ Emoji)\n- สรุปงานวันนี้ (เครื่อง, Notion, Calendar)\n- ทุกรายการต้องมี 'ไอเดียเตรียมตัวสั้นๆ' (1 บรรทัด)\n- ลงท้าย ค่ะ/คะ";
  const prompt = `งาน: ${taskList}, Notion: ${notionTaskList}, ปฏิทิน: ${calendarData}`;
  let summaryText = await callGroq(prompt, systemInstruction);
  if (!summaryText) summaryText = `อรุณสวัสดิ์ค่ะเจ้านาย! วันนี้มีรายการดังนี้ค่ะ:\n${taskList}\n${notionTaskList}\n${calendarData}`;
  await client.pushMessage({ to: config.userId, messages: [{ type: 'text', text: summaryText }] });
}

app.get('/ping', (req, res) => res.send('pong'));

cron.schedule('0 8 * * *', async () => await sendPushSummary(), { timezone: "Asia/Bangkok" });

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
        const systemInstruction = "คุณคือเลขาส่วนตัว แจ้งเตือนสั้นๆ พร้อมเสนอไอเดียเตรียมตัว 1 ประโยค (ลงท้าย ค่ะ/คะ)";
        const prompt = `แจ้งเตือนว่าอีก 15 นาทีจะมีนัดเรื่อง "${event.summary}"`;
        let reminderText = await callGroq(prompt, systemInstruction);
        if (!reminderText) reminderText = `🔔 อีก 15 นาทีจะมีนัด: ${event.summary} นะคะ`;
        await client.pushMessage({ to: config.userId, messages: [{ type: 'text', text: reminderText }] });
        notifiedEvents.add(event.id);
        setTimeout(() => notifiedEvents.delete(event.id), 60 * 60 * 1000);
      }
    }
  } catch (error) {}
}, { timezone: "Asia/Bangkok" });

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server is running on port ${PORT}`));
