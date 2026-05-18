require('dotenv').config();
const express = require('express');
const { middleware, messagingApi } = require('@line/bot-sdk');
const cron = require('node-cron');
const { getConfig } = require('./lib/config');
const { listTasks } = require('./lib/storage');
const { listUpcomingEvents, createEvent } = require('./lib/calendar');
const { addNotionTask, listPendingNotionTasks, updateNotionTask, deleteNotionTask } = require('./lib/notion');
const { searchMemory, storeInteraction, getWakeUpContext } = require('./lib/memory');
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
          description: { type: "string", description: "รายละเอียดงาน (เช่น เบอร์โทรศัพท์ หรือหมายเหตุเพิ่มเติม)" },
          priority: { type: "string", enum: ["Low", "Medium", "High"], description: "ระดับความสำคัญ" },
        },
        required: ["title"],
      },
    }
  },
  {
    type: "function",
    function: {
      name: "add_local_task",
      description: "เพิ่มงานใหม่ลงในระบบจัดเก็บข้อมูลในเครื่อง (Local Storage)",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "ชื่อหัวข้องาน" },
          time: { type: "string", description: "เวลาที่ต้องทำ (รูปแบบ HH:mm เช่น 09:00)" },
          priority: { type: "string", enum: ["low", "medium", "high"], description: "ระดับความสำคัญ" },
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
      name: "sync_tasks_to_notion",
      description: "ซิงค์งานที่บันทึกไว้ในเครื่องขึ้นไปที่ Notion",
      parameters: { type: "object", properties: {} },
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
      console.log('[TOOL]: create_calendar_event', args);
      const { summary, startTime, endTime } = args;
      const result = await createEvent(summary, startTime, endTime);
      return { success: true, event: result };
    } catch (error) {
      console.error('[TOOL ERROR]: create_calendar_event failed:', error.message);
      return { success: false, error: `Calendar API Error: ${error.message}. กรุณาตรวจสอบสิทธิ์การเข้าถึงหรือสถานะของแอปใน Google Cloud ค่ะ` };
    }
  },
  list_calendar_events: async () => {
    try {
      console.log('[TOOL]: list_calendar_events');
      const events = await listUpcomingEvents();
      if (!events || !Array.isArray(events)) {
        return { success: true, events: [] };
      }
      const simplified = events.map(e => {
        const start = e.start.dateTime || e.start.date;
        const end = e.end.dateTime || e.end.date;
        
        // Format to Thai Timezone for AI to understand easily
        const startThai = formatInTimeZone(parseISO(start), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm');
        const endThai = formatInTimeZone(parseISO(end), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm');
        
        return {
          summary: e.summary,
          start: startThai,
          end: endThai,
          original_start: start // Keep original just in case
        };
      });
      return { success: true, events: simplified };
    } catch (error) {
      console.error('[TOOL ERROR]: list_calendar_events failed:', error.message);
      return { success: false, error: `Calendar API Error: ${error.message}. เจ้านายอาจต้องรัน moo google-auth ใหม่อีกครั้ง หรือตรวจสอบสถานะแอปว่าเป็น Production หรือยังนะคะ` };
    }
  },
  add_notion_task: async (args) => {
    try {
      const { title, description, priority } = args;
      const result = await addNotionTask(title, description, priority);
      return { success: true, url: result.url };
    } catch (error) {
      return { success: false, error: "Notion error: " + error.message + ". แนะนำให้ลองบันทึกด้วย add_local_task แทนค่ะ" };
    }
  },
  add_local_task: async (args) => {
    try {
      const { title, time, priority } = args;
      const { addTask } = require('./lib/storage');
      addTask({ title, time, priority: priority || 'medium' });
      return { success: true, message: "บันทึกลงเครื่องเรียบร้อยแล้วค่ะ" };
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
  sync_tasks_to_notion: async () => {
    try {
      const { syncLocalTasksToNotion } = require('./lib/notion');
      const result = await syncLocalTasksToNotion();
      return { success: true, synced: result.synced, message: `ซิงค์งานสำเร็จ ${result.synced} รายการค่ะ` };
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

async function callGroqVision(imageBuffer, prompt = "ช่วยวิเคราะห์รูปนี้อย่างละเอียดและสรุปใจความสำคัญให้เจ้านายหน่อยค่ะ") {
  if (!config.groqApiKey) return "ขออภัยค่ะเจ้านาย เลขาไม่มี API Key สำหรับวิเคราะห์รูปภาพค่ะ";
  
  const base64Image = imageBuffer.toString('base64');
  const systemInstruction = "คุณคือเลขาส่วนตัวผู้หญิง (เลขาหมู) สุภาพ กระชับ ใจดี ตอบเป็นภาษาไทยและลงท้ายด้วย ค่ะ/คะ เสมอ คุณมีความสามารถในการวิเคราะห์รูปภาพได้ดีเยี่ยม";

  try {
    const payload = {
      model: "llama-3.2-90b-vision-preview",
      messages: [
        { role: "system", content: systemInstruction },
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            {
              type: "image_url",
              image_url: { url: `data:image/jpeg;base64,${base64Image}` }
            }
          ]
        }
      ],
      temperature: 0.5,
      max_tokens: 1024
    };

    const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', payload, {
      headers: { 'Authorization': `Bearer ${config.groqApiKey}`, 'Content-Type': 'application/json' }
    });

    return response.data.choices[0].message.content;
  } catch (error) {
    console.error('[Vision Error]:', error.response ? JSON.stringify(error.response.data) : error.message);
    return "ขออภัยค่ะเจ้านาย เลขามึนๆ วิเคราะห์รูปนี้ไม่ได้ค่ะ ลองส่งใหม่อีกทีนะคะ";
  }
}

const lineConfig = {
  channelAccessToken: config.channelAccessToken,
  channelSecret: config.channelSecret,
};

const client = new messagingApi.MessagingApiClient({
  channelAccessToken: config.channelAccessToken
});

const contentClient = new messagingApi.MessagingApiBlobClient({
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
  if (event.type !== 'message') return;

  if (event.message.type === 'image') {
    return handleImageEvent(event);
  }

  if (event.message.type === 'text') {
    const userMessage = event.message.text.trim();
    console.log(`[USER]: ${userMessage}`);

    // Strictly for "Pending Tasks Summary"
    const summaryKeywords = ['งานค้าง', 'มีงานอะไรค้าง', 'รายการงาน', 'งานที่ยังไม่เสร็จ'];
    if (summaryKeywords.some(k => userMessage.includes(k))) {
      return replySummary(event.replyToken);
    }

    // General questions including "What's on for tomorrow/today" goes through AI with tools
    return replyWithAI(event.replyToken, userMessage);
  }
}

async function handleImageEvent(event) {
  try {
    console.log('--- PROCESSING IMAGE MESSAGE ---');
    const stream = await contentClient.getMessageContent(event.message.id);
    
    // Convert stream to Buffer
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    
    const analysis = await callGroqVision(buffer);
    if (analysis) {
      return client.replyMessage({
        replyToken: event.replyToken,
        messages: [{ type: 'text', text: analysis }]
      });
    }
  } catch (error) {
    console.error('[HandleImage Error]:', error.message);
    return client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: 'เลขาได้รับรูปแล้วค่ะ แต่ดาวน์โหลดมาดูไม่ได้ ขออภัยนะคะเจ้านาย' }]
    });
  }
}

async function getDailySummaryData() {
  const localTasks = listTasks().filter(t => !t.completed);
  let notionTasks = [];
  let calendarEvents = [];
  
  try {
    if (config.notionApiKey && config.notionDatabaseId) notionTasks = await listPendingNotionTasks();
  } catch (e) {
    console.error('Error fetching Notion tasks:', e.message);
  }

  try {
    if (config.googleTokens) {
      const events = await listUpcomingEvents();
      const todayStr = formatInTimeZone(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
      calendarEvents = events.filter(event => {
        if (!event.start.dateTime && !event.start.date) return false;
        const start = event.start.dateTime || event.start.date;
        const eventDayStr = formatInTimeZone(parseISO(start), 'Asia/Bangkok', 'yyyy-MM-dd');
        return eventDayStr === todayStr;
      });
    }
  } catch (e) {
    console.error('Error fetching Calendar events:', e.message);
  }

  // Include description for AI to provide better preparation ideas
  const taskList = localTasks.map(t => `- ${t.title}${t.time ? ` [${t.time}]` : ''}${t.description ? ` (รายละเอียด: ${t.description})` : ''}`).join('\n');
  const notionTaskList = notionTasks.map(t => `- [${t.priority}] ${t.title}${t.description ? ` (รายละเอียด: ${t.description})` : ''}`).join('\n');
  const calendarData = calendarEvents.map(e => {
    const start = e.start.dateTime || e.start.date;
    const timeStr = e.start.dateTime ? formatInTimeZone(parseISO(start), 'Asia/Bangkok', 'HH:mm') : 'ทั้งวัน';
    return `- ${e.summary} [${timeStr}]`;
  }).join('\n');

  return { taskList, notionTaskList, calendarData };
}

async function replySummary(replyToken) {
  const data = await getDailySummaryData();
  const { taskList, notionTaskList, calendarData } = data;
  const systemInstruction = "คุณคือเลขาส่วนตัวผู้หญิง (เลขาหมู) สุภาพ กระชับ ใจดี ตอบเป็นภาษาไทยและลงท้ายด้วย ค่ะ/คะ เสมอ";
  const prompt = `ข้อมูลงานค้างและนัดหมายปัจจุบัน:
งานในเครื่อง: ${taskList || 'ไม่มี'}
งาน Notion: ${notionTaskList || 'ไม่มี'}
นัดหมายวันนี้: ${calendarData || 'ไม่มี'}

ภารกิจ:
1. สรุปเฉพาะ "งานค้าง" และ "นัดหมายวันนี้"
2. **ห้าม** แสดงข้อความว่า "ไม่มีงาน..." ถ้าส่วนนั้นไม่มีงานให้ข้ามไปเลย
3. ทุกรายการต้องเสนอ "ไอเดียเตรียมตัวสั้นๆ" โดยวิเคราะห์จากรายละเอียด (บรรทัดเดียวจบ)
4. ใช้ Emoji ให้สวยงาม`;

  const responseText = await callGroq(prompt, systemInstruction);
  if (responseText) return client.replyMessage({ replyToken, messages: [{ type: 'text', text: responseText }] });
  
  let msg = `\n[เลขาหมู] รายการสำหรับวันนี้ค่ะ:\n${calendarData ? `📅 นัดหมาย:\n${calendarData}\n` : ''}${taskList || notionTaskList ? `📝 งานค้าง:\n${taskList}\n${notionTaskList}` : ''}`;
  return client.replyMessage({ replyToken, messages: [{ type: 'text', text: msg }] });
}

async function replyWithAI(replyToken, userMessage) {
  const now = new Date();
  const bangkokTime = formatInTimeZone(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  
  // Get memory context
  const memoryContext = searchMemory(userMessage);
  const wakeUpContext = getWakeUpContext();

  const systemInstruction = `คุณคือเลขาส่วนตัวผู้หญิงชื่อ 'เลขาหมู' สุภาพ เป็นกันเอง ตอบสั้น กระชับ ลงท้าย ค่ะ/คะ เสมอ ห้ามใช้ 'ครับ' 
ความสามารถ: จัดการ Google Calendar, Notion และ Local Storage (งานในเครื่อง) ได้ผ่านเครื่องมือที่กำหนดให้

บริบทจากความจำ (MemPalace):
${memoryContext || '(ไม่มีข้อมูลในความจำที่เกี่ยวข้อง)'}

บริบทโครงการ (Wake-up Context):
${wakeUpContext || '(ไม่มีบริบทโครงการ)'}

เงื่อนไขและลำดับความสำคัญ:
1. สำหรับการ "ลงงาน" หรือ "จดบันทึก":
   - หากเจ้านายสั่งงานที่มีรายละเอียดเยอะ หรือเป็นโปรเจกต์ ให้พยายามใช้ add_notion_task ก่อน
   - หาก Notion ไม่ได้ตั้งค่าหรือเกิดข้อผิดพลาด (Error) ให้สลับไปใช้ add_local_task ทันทีโดยไม่ต้องถามซ้ำ
   - หากเป็นงานด่วนที่มีระบุเวลาชัดเจน (เช่น 09:00) สามารถใช้ add_local_task ได้เลย
2. สำหรับการ "เพิ่มนัดหมาย" (Google Calendar):
   - หากเจ้านายไม่ได้ระบุปี ให้ใช้ "ปีปัจจุบัน" จากเวลาปัจจุบันที่กำหนดให้เสมอ ห้ามเดาเป็นปีในอดีต
3. หากคำสั่งมีความซับซ้อน (เช่น มีหลายชื่อ หลายเบอร์โทร):
   - ให้สรุปข้อมูลให้ครบถ้วนในช่อง description (สำหรับ Notion) หรือรวมไว้ในชื่อ title (สำหรับ Local)
4. หากมีนัดหมายหรืองานค้าง ต้องเสนอไอเดียเตรียมตัวสั้นๆ เสมอ
5. หากต้องการอัปเดตหรือลบงานใน Notion แต่ยังไม่มี pageId ให้เรียกใช้ list_pending_notion_tasks ก่อนเสมอ ห้ามเดา ID
6. หากเจ้านายบอกว่างานซ้ำกัน ให้ดึงรายการมาดู แล้วลบอันที่ซ้ำออกให้เหลือเพียงอันเดียวที่ข้อมูลครบที่สุด

เวลาปัจจุบัน: ${bangkokTime} (GMT+7)
ปีปัจจุบัน: ${new Date().getFullYear()} (พ.ศ. ${new Date().getFullYear() + 543})`;

  const responseText = await callGroq(userMessage, systemInstruction, true);
  if (responseText) {
    // Store interaction in memory
    storeInteraction(userMessage, responseText);
    return client.replyMessage({ replyToken, messages: [{ type: 'text', text: responseText }] });
  }
  await client.replyMessage({ replyToken, messages: [{ type: 'text', text: 'ขออภัยค่ะเจ้านาย เลขามึนไปนิดนึง ลองใหม่อีกทีนะคะ' }] });
}

async function sendPushSummary() {
  const { taskList, notionTaskList, calendarData } = await getDailySummaryData();
  const systemInstruction = "คุณคือเลขาส่วนตัวผู้หญิง (เลขาหมู) สรุปงานวันนี้แบบสั้น กระชับ สวยงาม (ใช้ Emoji)\n- สรุปงานวันนี้ (เครื่อง, Notion, Calendar)\n- ทุกรายการต้องมี 'ไอเดียเตรียมตัวสั้นๆ' (1 บรรทัด)\n- ลงท้าย ค่ะ/คะ";
  const prompt = `งาน: ${taskList || 'ไม่มี'}, Notion: ${notionTaskList || 'ไม่มี'}, ปฏิทิน: ${calendarData || 'ไม่มี'}`;
  let summaryText = await callGroq(prompt, systemInstruction);
  if (!summaryText) summaryText = `อรุณสวัสดิ์ค่ะเจ้านาย! วันนี้มีรายการดังนี้ค่ะ:\n${calendarData ? `📅 นัดหมาย:\n${calendarData}\n` : ''}${taskList || notionTaskList ? `📝 งานค้าง:\n${taskList}\n${notionTaskList}` : ''}`;
  await client.pushMessage({ to: config.userId, messages: [{ type: 'text', text: summaryText }] });
}

app.get('/ping', (req, res) => res.send('pong'));
app.get('/trigger-summary', async (req, res) => {
  try {
    await sendPushSummary();
    res.send('Summary sent!');
  } catch (error) {
    res.status(500).send(error.message);
  }
});


// Sync tasks from Local to Notion automatically every hour
cron.schedule('0 * * * *', async () => {
  try {
    const { syncLocalTasksToNotion } = require('./lib/notion');
    await syncLocalTasksToNotion();
    console.log('[Cron] Auto-synced local tasks to Notion.');
  } catch (error) {
    console.error('[Cron Error] Sync failed:', error.message);
  }
}, { timezone: "Asia/Bangkok" });

cron.schedule('0 8 * * *', async () => {
  try {
    const { syncLocalTasksToNotion } = require('./lib/notion');
    await syncLocalTasksToNotion();
  } catch (e) {}
  await sendPushSummary();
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
