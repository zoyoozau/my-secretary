require('dotenv').config();
const express = require('express');
const { middleware, messagingApi } = require('@line/bot-sdk');
const cron = require('node-cron');
const { getConfig } = require('./lib/config');
const { listUpcomingEvents, createEvent } = require('./lib/calendar');
const { addNotionTask, listPendingNotionTasks, updateNotionTask, deleteNotionTask } = require('./lib/notion');
const { searchMemory, storeInteraction, getWakeUpContext } = require('./lib/memory');
const { isToday, parseISO, format, differenceInMinutes } = require('date-fns');
const { formatInTimeZone } = require('date-fns-tz');
const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createSummaryFlex, createReminderFlex, createConflictFlex, createSuccessFlex, createCalendarListFlex, createFreeSlotsFlex, createDatePickerFlex } = require('./lib/flex');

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
      name: "get_schedule_summary",
      description: "ดูสรุปนัดหมายและงานค้างสำหรับวันที่ระบุ (ใช้เมื่อเจ้านายถามว่าวันนี้/วันไหนมีอะไรบ้าง หรือขอดูสรุปงาน)",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "วันที่ต้องการดู (YYYY-MM-DD เช่น 2024-05-04)" },
        },
        required: ["date"],
      },
    }
  },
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
      name: "update_calendar_event",
      description: "อัปเดตหรือเลื่อนนัดหมายเดิมใน Google Calendar",
      parameters: {
        type: "object",
        properties: {
          eventId: { type: "string", description: "ID ของนัดหมายที่ต้องการอัปเดต" },
          summary: { type: "string", description: "หัวข้อนัดหมายใหม่" },
          startTime: { type: "string", description: "เวลาเริ่มใหม่ (ISO 8601 with +07:00)" },
          endTime: { type: "string", description: "เวลาจบใหม่ (ISO 8601 with +07:00)" },
        },
        required: ["eventId", "summary", "startTime", "endTime"],
      },
    }
  },
  {
    type: "function",
    function: {
      name: "delete_calendar_event",
      description: "ยกเลิกหรือลบนัดหมายใน Google Calendar",
      parameters: {
        type: "object",
        properties: {
          eventId: { type: "string", description: "ID ของนัดหมายที่ต้องการลบ" },
        },
        required: ["eventId"],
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
          startTime: { type: "string", description: "เวลาที่ต้องการให้แจ้งเตือน (ISO 8601 with +07:00 เช่น 2024-05-04T13:30:00+07:00)" },
          force: { type: "boolean", description: "บังคับจดงานแม้ว่าจะมีงานที่ชื่อคล้ายกันอยู่แล้ว (ใช้เมื่อเจ้านายยืนยัน)" },
          creator: { type: "string", description: "ชื่อผู้สั่งงาน (ระบบจะใส่ให้โดยอัตโนมัติ)" },
          remind: { type: "boolean", description: "เปิดระบบแจ้งเตือนและปิดงานอัตโนมัติ (ต้องเป็น true หากเจ้านายสั่งให้ 'แจ้งเตือน' หรือ 'เตือนด้วย')" },
        },
        required: ["title"],
      },
    }
  },
  {
    type: "function",
    function: {
      name: "get_free_slots",
      description: "หาช่วงเวลาว่างใน Google Calendar สำหรับวันที่ระบุ",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "วันที่ต้องการหา (YYYY-MM-DD เช่น 2024-05-04)" },
          durationMinutes: { type: "number", description: "ระยะเวลาที่ต้องการ (นาที) เช่น 60" },
        },
        required: ["date"],
      },
    }
  },
  {
    type: "function",
    function: {
      name: "update_notion_task",
      description: "แก้ไขข้อมูลงานใน Notion (ชื่อ, รายละเอียด, สถานะ, หรือเวลาแจ้งเตือน)",
      parameters: {
        type: "object",
        properties: {
          pageId: { type: "string", description: "ID ของหน้าที่ต้องการอัปเดต" },
          title: { type: "string", description: "ชื่อหัวข้องานใหม่" },
          description: { type: "string", description: "รายละเอียดงานใหม่" },
          status: { type: "string", enum: ["To Do", "In Progress", "Done"], description: "สถานะใหม่" },
          priority: { type: "string", enum: ["Low", "Medium", "High"], description: "ระดับความสำคัญใหม่" },
          startTime: { type: "string", description: "เวลาแจ้งเตือนใหม่ (ISO 8601)" },
          remind: { type: "boolean", description: "เปิด/ปิด ระบบแจ้งเตือนและปิดงานอัตโนมัติ" },
        },
        required: ["pageId"],
      },
    }
  },
  {
    type: "function",
    function: {
      name: "search_notion_task",
      description: "ค้นหางานใน Notion ด้วยคีย์เวิร์ด เพื่อเอา ID มาใช้แก้ไขหรือลบงาน",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "คำที่ต้องการค้นหา (เช่น ชื่อพนักงาน หรือชื่อโปรเจกต์)" },
        },
        required: ["query"],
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
  get_schedule_summary: async (args) => {
    try {
      console.log('[TOOL]: get_schedule_summary', args);
      const targetDate = parseISO(args.date);
      const data = await getDailySummaryData(targetDate);
      
      const dayNames = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
      const monthNames = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
      const label = `วัน${dayNames[targetDate.getDay()]}${targetDate.getDate()} ${monthNames[targetDate.getMonth()]}`;
      
      const flexMessage = createSummaryFlex(data.rawNotionTasks, data.rawCalendarEvents, `รายการสำหรับ${label}ค่ะ`);
      return { success: true, useFlex: true, flex: flexMessage };
    } catch (error) {
      return { success: false, error: error.message };
    }
  },
  create_calendar_event: async (args) => {
    try {
      console.log('[TOOL]: create_calendar_event (Smart Check)', args);
      const { summary, startTime, endTime } = args;
      
      // Smart Check: Conflict Detection
      const events = await listUpcomingEvents();
      const start = parseISO(startTime);
      const end = parseISO(endTime);
      
      const conflicts = events.filter(e => {
        const eStart = parseISO(e.start.dateTime || e.start.date);
        const eEnd = parseISO(e.end.dateTime || e.end.date);
        return (start < eEnd && end > eStart);
      });

      if (conflicts.length > 0) {
        const flexMessage = createConflictFlex(summary, conflicts.map(c => ({ 
          summary: c.summary, 
          start: c.start.dateTime || c.start.date 
        })));
        return { 
          success: false, 
          useFlex: true,
          flex: flexMessage,
          error: `ตรวจพบการนัดซ้อนค่ะ`,
          conflict: true
        };
      }

      const result = await createEvent(summary, startTime, endTime);
      const timeStr = formatInTimeZone(start, 'Asia/Bangkok', 'HH:mm');
      const flexSuccess = createSuccessFlex(summary, 'calendar', { time: timeStr, url: result.htmlLink });

      return { success: true, useFlex: true, flex: flexSuccess, event: result };
    } catch (error) {
      console.error('[TOOL ERROR]: create_calendar_event failed:', error.message);
      return { success: false, error: `Calendar API Error: ${error.message}` };
    }
  },
  update_calendar_event: async (args) => {
    try {
      console.log('[TOOL]: update_calendar_event', args);
      const { eventId, summary, startTime, endTime } = args;
      const result = await require('./lib/calendar').updateEvent(eventId, summary, startTime, endTime);
      return { success: true, event: result };
    } catch (error) {
      console.error('[TOOL ERROR]: update_calendar_event failed:', error.message);
      return { success: false, error: `Calendar API Error: ${error.message}` };
    }
  },
  delete_calendar_event: async (args) => {
    try {
      console.log('[TOOL]: delete_calendar_event', args);
      const { eventId } = args;
      await require('./lib/calendar').deleteEvent(eventId);
      return { success: true };
    } catch (error) {
      console.error('[TOOL ERROR]: delete_calendar_event failed:', error.message);
      return { success: false, error: `Calendar API Error: ${error.message}` };
    }
  },
  get_free_slots: async (args) => {
    try {
      console.log('[TOOL]: get_free_slots', args);
      const { date, durationMinutes = 30 } = args;
      const events = await listUpcomingEvents();
      
      const targetDay = date; // YYYY-MM-DD
      const dayEvents = events.filter(e => {
        const start = e.start.dateTime || e.start.date;
        return formatInTimeZone(parseISO(start), 'Asia/Bangkok', 'yyyy-MM-dd') === targetDay;
      }).sort((a, b) => {
        const startA = parseISO(a.start.dateTime || a.start.date);
        const startB = parseISO(b.start.dateTime || b.start.date);
        return startA - startB;
      });

      const workStart = parseISO(`${targetDay}T08:00:00+07:00`);
      const workEnd = parseISO(`${targetDay}T18:00:00+07:00`);
      
      const freeSlots = [];
      let lastEnd = workStart;

      for (const event of dayEvents) {
        const eventStart = parseISO(event.start.dateTime || event.start.date);
        const eventEnd = parseISO(event.end.dateTime || event.end.date);

        if (differenceInMinutes(eventStart, lastEnd) >= durationMinutes) {
          freeSlots.push({
            start: formatInTimeZone(lastEnd, 'Asia/Bangkok', 'HH:mm'),
            end: formatInTimeZone(eventStart, 'Asia/Bangkok', 'HH:mm')
          });
        }
        if (eventEnd > lastEnd) lastEnd = eventEnd;
      }

      if (differenceInMinutes(workEnd, lastEnd) >= durationMinutes) {
        freeSlots.push({
          start: formatInTimeZone(lastEnd, 'Asia/Bangkok', 'HH:mm'),
          end: formatInTimeZone(workEnd, 'Asia/Bangkok', 'HH:mm')
        });
      }

      const flexMessage = createFreeSlotsFlex(targetDay, freeSlots);
      return { success: true, useFlex: true, flex: flexMessage, date: targetDay, freeSlots };
    } catch (error) {
      console.error('[TOOL ERROR]: get_free_slots failed:', error.message);
      return { success: false, error: error.message };
    }
  },
  list_calendar_events: async (args) => {
    try {
      console.log('[TOOL]: list_calendar_events', args);
      const events = await listUpcomingEvents();
      if (!events || !Array.isArray(events)) {
        return { success: true, events: [] };
      }
      const simplified = events.map(e => {
        const start = e.start.dateTime || e.start.date;
        const end = e.end.dateTime || e.end.date;
        return { 
          id: e.id,
          summary: e.summary, 
          start: start, 
          end: end 
        };
      });

      const flexMessage = createCalendarListFlex(simplified, "รายการนัดหมายที่กำลังจะมาถึงค่ะ");
      return { success: true, useFlex: true, flex: flexMessage, events: simplified };
    } catch (error) {
      console.error('[TOOL ERROR]: list_calendar_events failed:', error.message);
      return { success: false, error: `Calendar API Error: ${error.message}` };
    }
  },
  add_notion_task: async (args) => {
    try {
      console.log('[TOOL]: add_notion_task (Smart Check)', args);
      const { title, description, priority, startTime, force, creator, remind } = args;

      // Smart Check: Existing Task Detection
      if (!force) {
        const existingTasks = await listPendingNotionTasks();
        const duplicate = existingTasks.find(t => 
          t.title.toLowerCase().includes(title.toLowerCase()) || 
          title.toLowerCase().includes(t.title.toLowerCase())
        );

        if (duplicate) {
          return { 
            success: false, 
            error: `เลขาพบว่ามีงานที่ชื่อคล้ายกันอยู่แล้วคือ "${duplicate.title}" ค่ะ`,
            duplicate: true,
            existingTask: duplicate
          };
        }
      }

      const result = await addNotionTask(title, description, priority, startTime, creator, remind);
      const timeStr = startTime ? formatInTimeZone(parseISO(startTime), 'Asia/Bangkok', 'HH:mm') : null;
      const flexSuccess = createSuccessFlex(title, 'notion', { time: timeStr, url: result.url });

      return { success: true, useFlex: true, flex: flexSuccess, url: result.url };
    } catch (error) {
      return { success: false, error: "Notion error: " + error.message };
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
      console.log('[TOOL]: update_notion_task', args);
      const { pageId, title, description, status, priority, startTime, remind } = args;
      await updateNotionTask(pageId, { 
        title, 
        description, 
        status, 
        priority, 
        date: startTime,
        remind
      });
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
  },
  search_notion_task: async (args) => {
    try {
      console.log('[TOOL]: search_notion_task', args);
      const { query } = args;
      const tasks = await require('./lib/notion').searchNotionTask(query);
      return { success: true, tasks };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }
};

async function transcribeAudio(audioBuffer) {
  if (!config.groqApiKey) return null;

  try {
    const tempFilePath = path.join(os.tmpdir(), `audio_${Date.now()}.m4a`);
    fs.writeFileSync(tempFilePath, audioBuffer);

    const form = new FormData();
    form.append('file', fs.createReadStream(tempFilePath));
    form.append('model', 'whisper-large-v3');
    form.append('language', 'th');
    form.append('response_format', 'json');

    const response = await axios.post('https://api.groq.com/openai/v1/audio/transcriptions', form, {
      headers: {
        ...form.getHeaders(),
        'Authorization': `Bearer ${config.groqApiKey}`
      }
    });

    // Clean up
    fs.unlinkSync(tempFilePath);

    return response.data.text;
  } catch (error) {
    console.error('[STT Error]:', error.response ? JSON.stringify(error.response.data) : error.message);
    return null;
  }
}

async function callGroq(prompt, systemInstruction = "", useTools = false) {
  if (!config.groqApiKey) {
    console.warn('[AI WARNING]: Groq API Key is missing.');
    return null;
  }
  
  console.log('--- AI INTERACTION START ---');
  console.log(`[PROMPT]: ${prompt}`);
  if (systemInstruction) console.log(`[SYSTEM]: ${systemInstruction}`);

  const collectedFlex = [];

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

      // Add a small nudge to system instruction if tool use fails
      if (i > 0) {
        messages[0].content += "\n(โปรดใช้รูปแบบ Tool Calling ที่ถูกต้องด้วยการใส่ช่องว่างให้ครบถ้วน)";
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

          if (result.useFlex && result.flex) {
            collectedFlex.push(result.flex);
          }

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
        return { content: message.content, flexMessages: collectedFlex };
      }
    }
    
    console.warn('[AI WARNING]: Max tool call rounds reached.');
    return { content: messages[messages.length - 1].content, flexMessages: collectedFlex };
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
  if (event.type === 'postback') {
    return handlePostbackEvent(event);
  }

  if (event.type !== 'message') return;

  if (event.message.type === 'audio') {
    return handleAudioEvent(event);
  }

  if (event.message.type === 'image') {
    return handleImageEvent(event);
  }

  if (event.message.type === 'text') {
    const userMessage = event.message.text.trim();
    console.log(`[USER]: ${userMessage}`);

    // Fetch user profile name from LINE
    let userProfile = { displayName: 'เจ้านาย (ไม่ระบุชื่อ)' };
    try {
      userProfile = await client.getProfile(event.source.userId);
    } catch (e) {
      console.warn('[LINE ERROR]: Could not fetch user profile:', e.message);
    }

    // Improved Summary/Schedule Intent Detection (Exclude "Add" actions and specific times)
    const hasAddVerb = /เพิ่ม|จด|ลง|บันทึก|ช่วยนัด/.test(userMessage);
    const hasTimePattern = /\d{1,2}[:.]\d{2}/.test(userMessage);
    
    const isSummaryRequest = (/งานค้าง|รายการงาน|งานที่ยังไม่เสร็จ/.test(userMessage) || 
                             ((/นัด|ตาราง|งาน|รายการ|มีอะไร|ทำอะไร/.test(userMessage)) && (/วันนี้|พรุ่งนี้|วัน/.test(userMessage)))) &&
                             !hasAddVerb && !hasTimePattern;
    
    if (isSummaryRequest) {
      try {
        await replySummary(event.replyToken, userMessage);
        return;
      } catch (err) {
        console.error('replySummary critical error:', err);
        // Do NOT call replyWithAI here with the same token, it will fail with 400 Invalid Token
        // Instead, try to push a simple message if possible, or just log it
      }
    }

    // General questions including "What's on for tomorrow/today" goes through AI with tools
    return replyWithAI(event.replyToken, userMessage, userProfile);
  }
}

async function handleAudioEvent(event) {
  try {
    console.log('--- PROCESSING AUDIO MESSAGE ---');
    const stream = await contentClient.getMessageContent(event.message.id);
    
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    
    const transcription = await transcribeAudio(buffer);
    if (transcription) {
      console.log(`[STT]: ${transcription}`);
      
      let userProfile = { displayName: 'เจ้านาย (ไม่ระบุชื่อ)' };
      try {
        userProfile = await client.getProfile(event.source.userId);
      } catch (e) {}

      // Check for summary/schedule intent in transcription
      const hasAddVerb = /เพิ่ม|จด|ลง|บันทึก|ช่วยนัด/.test(transcription);
      const hasTimePattern = /\d{1,2}[:.]\d{2}/.test(transcription);

      const isSummaryRequest = (/งานค้าง|รายการงาน|งานที่ยังไม่เสร็จ/.test(transcription) || 
                               ((/นัด|ตาราง|งาน|รายการ|มีอะไร|ทำอะไร/.test(transcription)) && (/วันนี้|พรุ่งนี้|วัน/.test(transcription)))) &&
                               !hasAddVerb && !hasTimePattern;
      
      if (isSummaryRequest) {
        return replySummary(event.replyToken, transcription).catch(err => {
          console.error('replySummary error (Audio):', err);
          return replyWithAI(event.replyToken, transcription, userProfile);
        });
      }

      // Treat transcription as text message
      return replyWithAI(event.replyToken, transcription, userProfile);
    } else {
      return client.replyMessage({
        replyToken: event.replyToken,
        messages: [{ type: 'text', text: 'ขออภัยค่ะ เลขาแกะเทปเสียงนี้ไม่ได้ค่ะ ลองพูดใหม่อีกทีนะคะ' }]
      });
    }
  } catch (error) {
    console.error('[HandleAudio Error]:', error.message);
    return client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: 'เลขาได้รับเสียงแล้วค่ะ แต่มีปัญหาทางเทคนิคในการประมวลผลค่ะ' }]
    });
  }
}

async function handlePostbackEvent(event) {
  const data = new URLSearchParams(event.postback.data);
  const action = data.get('action');

  if (action === 'done_task') {
    const pageId = data.get('id');
    try {
      await updateNotionTask(pageId, { status: 'Done' });
      return client.replyMessage({
        replyToken: event.replyToken,
        messages: [{ type: 'text', text: 'รับทราบค่ะ! เลขาปรับสถานะงานนี้เป็น Done ให้เรียบร้อยแล้วค่ะ ✨' }]
      });
    } catch (error) {
      console.error('[Postback Error]:', error.message);
      return client.replyMessage({
        replyToken: event.replyToken,
        messages: [{ type: 'text', text: 'ขออภัยค่ะ มีข้อผิดพลาดในการอัปเดตสถานะงานค่ะ' }]
      });
    }
  }

  if (action === 'reschedule_event') {
    const eventId = data.get('id');
    const summary = data.get('summary');
    const datePicker = createDatePickerFlex(eventId, summary);
    return client.replyMessage({
      replyToken: event.replyToken,
      messages: [datePicker]
    });
  }

  if (action === 'select_reschedule_date') {
    const eventId = data.get('id');
    const summary = data.get('summary');
    let selectedDate = data.get('date');

    if (!selectedDate && event.postback.params && event.postback.params.date) {
      selectedDate = event.postback.params.date;
    }

    if (selectedDate === 'today') {
      selectedDate = formatInTimeZone(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
    } else if (selectedDate === 'tomorrow') {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      selectedDate = formatInTimeZone(tomorrow, 'Asia/Bangkok', 'yyyy-MM-dd');
    }

    if (selectedDate) {
      const freeResult = await tools.get_free_slots({ date: selectedDate });
      if (freeResult.success) {
        // Pass eventId and summary to make the slots card interactive for rescheduling
        const flexMsg = createFreeSlotsFlex(selectedDate, freeResult.freeSlots, eventId, summary);
        return client.replyMessage({
          replyToken: event.replyToken,
          messages: [flexMsg]
        });
      }
    }
  }

  if (action === 'execute_reschedule') {
    const eventId = data.get('id');
    const summary = data.get('summary');
    const date = data.get('date');
    const start = data.get('start');
    const end = data.get('end');

    try {
      const startTime = `${date}T${start}:00+07:00`;
      const endTime = `${date}T${end}:00+07:00`;
      
      const result = await require('./lib/calendar').updateEvent(eventId, summary, startTime, endTime);
      const flexSuccess = createSuccessFlex(summary, 'calendar', { time: `${start} - ${end}`, url: result.htmlLink });
      
      return client.replyMessage({
        replyToken: event.replyToken,
        messages: [flexSuccess]
      });
    } catch (error) {
      console.error('[Reschedule Execution Error]:', error.message);
      return client.replyMessage({
        replyToken: event.replyToken,
        messages: [{ type: 'text', text: `ขออภัยค่ะ เลื่อนนัดไม่สำเร็จ: ${error.message}` }]
      });
    }
  }

  if (action === 'confirm_delete_event') {
    const eventId = data.get('id');
    const summary = data.get('summary');
    
    const confirmFlex = {
      "type": "flex",
      "altText": `ยืนยันการยกเลิกนัด: ${summary}`,
      "contents": {
        "type": "bubble",
        "body": {
          "type": "box",
          "layout": "vertical",
          "contents": [
            { "type": "text", "text": "🗑️ ยืนยันการยกเลิก", "weight": "bold", "size": "md", "color": "#FF4B4B" },
            { "type": "text", "text": `เจ้านายแน่ใจนะคะว่าต้องการยกเลิกนัดเรื่อง "${summary}"?`, "margin": "md", "wrap": true, "size": "sm" }
          ]
        },
        "footer": {
          "type": "box",
          "layout": "horizontal",
          "spacing": "sm",
          "contents": [
            {
              "type": "button",
              "action": {
                "type": "postback",
                "label": "ใช่, ยกเลิกเลย",
                "data": `action=delete_event&id=${eventId}&summary=${encodeURIComponent(summary)}`
              },
              "style": "primary",
              "color": "#FF4B4B"
            },
            {
              "type": "button",
              "action": { "type": "message", "label": "ไม่เอาแล้ว", "text": "ไม่ต้องยกเลิกนัดแล้วค่ะ" },
              "style": "secondary"
            }
          ]
        }
      }
    };

    return client.replyMessage({ replyToken: event.replyToken, messages: [confirmFlex] });
  }

  if (action === 'delete_event') {
    const eventId = data.get('id');
    const summary = data.get('summary');
    try {
      await require('./lib/calendar').deleteEvent(eventId);
      return client.replyMessage({
        replyToken: event.replyToken,
        messages: [{ type: 'text', text: `ยกเลิกนัดหมายเรื่อง "${summary}" ให้เรียบร้อยแล้วค่ะ 🗑️` }]
      });
    } catch (error) {
      return client.replyMessage({
        replyToken: event.replyToken,
        messages: [{ type: 'text', text: `ขออภัยค่ะ ยกเลิกนัดไม่สำเร็จ: ${error.message}` }]
      });
    }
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

async function getDailySummaryData(targetDate = new Date()) {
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
      const targetStr = formatInTimeZone(targetDate, 'Asia/Bangkok', 'yyyy-MM-dd');
      calendarEvents = events.filter(event => {
        if (!event.start.dateTime && !event.start.date) return false;
        const start = event.start.dateTime || event.start.date;
        const eventDayStr = formatInTimeZone(parseISO(start), 'Asia/Bangkok', 'yyyy-MM-dd');
        return eventDayStr === targetStr;
      });
    }
  } catch (e) {
    console.error('Error fetching Calendar events:', e.message);
  }

  const notionTaskList = notionTasks.map(t => `- [${t.priority}] ${t.title}${t.description ? ` (รายละเอียด: ${t.description})` : ''}`).join('\n');
  const calendarData = calendarEvents.map(e => {
    const start = e.start.dateTime || e.start.date;
    const timeStr = e.start.dateTime ? formatInTimeZone(parseISO(start), 'Asia/Bangkok', 'HH:mm') : 'ทั้งวัน';
    return `- ${e.summary} [${timeStr}]`;
  }).join('\n');

  return { notionTaskList, calendarData, rawNotionTasks: notionTasks, rawCalendarEvents: calendarEvents };
}

async function replySummary(replyToken, userMessage) {
  const now = new Date();
  const bangkokTime = formatInTimeZone(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  
  // Use AI to parse the date from user message
  const dateParserSystem = `คุณคือผู้ช่วยจัดการวันที่ หน้าที่ของคุณคือสกัดเอาวันที่จากข้อความของผู้ใช้ให้อยู่ในรูปแบบ YYYY-MM-DD เท่านั้น ห้ามตอบอย่างอื่น
เวลาปัจจุบัน: ${bangkokTime}
ตัวอย่าง:
- "พรุ่งนี้" -> "2024-05-20" (ถ้าวันนี้ 19)
- "วันอาทิตย์นี้" -> "2024-05-26" (ถ้าวันนี้ 21 และวันอาทิตย์หน้าคือ 26)
- "วันจันทร์" -> ให้หาวันจันทร์ที่ใกล้ที่สุดนับจากวันนี้ไปในอนาคต`;

  let parsedResponse = await callGroq(userMessage, dateParserSystem);
  let parsedDateStr = parsedResponse ? parsedResponse.content : null;
  let targetDate = new Date();
  let dateLabel = "วันนี้";

  if (parsedDateStr && /^\d{4}-\d{2}-\d{2}$/.test(parsedDateStr.trim())) {
    targetDate = parseISO(parsedDateStr.trim());
    const isTodayDate = formatInTimeZone(now, 'Asia/Bangkok', 'yyyy-MM-dd') === parsedDateStr.trim();
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const isTomorrowDate = formatInTimeZone(tomorrow, 'Asia/Bangkok', 'yyyy-MM-dd') === parsedDateStr.trim();
    
    if (isTodayDate) dateLabel = "วันนี้";
    else if (isTomorrowDate) dateLabel = "พรุ่งนี้";
    else {
      const dayNames = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
      const monthNames = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
      const day = targetDate.getDay();
      const dateNum = targetDate.getDate();
      const month = targetDate.getMonth();
      dateLabel = `วัน${dayNames[day]}${dateNum} ${monthNames[month]}`;
    }
  } else if (userMessage.includes('พรุ่งนี้')) {
    targetDate.setDate(targetDate.getDate() + 1);
    dateLabel = "พรุ่งนี้";
  }

  const data = await getDailySummaryData(targetDate);
  const { notionTaskList, calendarData, rawNotionTasks, rawCalendarEvents } = data;
  
  const systemInstruction = "คุณคือเลขาส่วนตัวผู้หญิง (เลขาหมู) สุภาพ กระชับ ใจดี ตอบเป็นภาษาไทยและลงท้ายด้วย ค่ะ/คะ เสมอ";
  const prompt = `ข้อมูลงานค้างและนัดหมาย ${dateLabel}:
งาน Notion (ทั้งหมดที่ค้าง): ${notionTaskList || 'ไม่มี'}
นัดหมาย ${dateLabel}: ${calendarData || 'ไม่มี'}

ภารกิจ:
1. วิเคราะห์รายการสำหรับ ${dateLabel} และเสนอ "ไอเดียเตรียมตัวสั้นๆ" (บรรทัดเดียวรวมกัน)
2. ห้ามใช้คำขึ้นต้นว่า "วันนี้มีนัด..." ให้เข้าเรื่องไอเดียเตรียมตัวเลย`;

  const groqResult = await callGroq(prompt, systemInstruction);
  const noteText = groqResult ? groqResult.content : null;
  const flexMessage = createSummaryFlex(rawNotionTasks, rawCalendarEvents, `รายการสำหรับ${dateLabel}ค่ะ`, noteText);
  
  return client.replyMessage({ replyToken, messages: [flexMessage] });
}

async function replyWithAI(replyToken, userMessage, userProfile) {
  const now = new Date();
  const bangkokTime = formatInTimeZone(now, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
  
  // Get memory context
  const memoryContext = searchMemory(userMessage);
  const wakeUpContext = getWakeUpContext();

  const systemInstruction = `คุณคือเลขาส่วนตัวผู้หญิงชื่อ 'เลขาหมู' สุภาพ เป็นกันเอง ตอบสั้น กระชับ ลงท้าย ค่ะ/คะ เสมอ ห้ามใช้ 'ครับ' 
ความสามารถ: จัดการ Google Calendar และ Notion ได้ผ่านเครื่องมือที่กำหนดให้

ชื่อผู้สั่งงานปัจจุบัน: ${userProfile.displayName}

บริบทจากความจำ (MemPalace):
${memoryContext || '(ไม่มีข้อมูลในความจำที่เกี่ยวข้อง)'}

บริบทโครงการ (Wake-up Context):
${wakeUpContext || '(ไม่มีบริบทโครงการ)'}

คู่มือการตีความเวลาไทย (Thai Time Mapping):
- "เช้า" = 08:00 หรือ 09:00
- "สิบโมง" = 10:00 / "สิบเอ็ดโมง" = 11:00
- "เที่ยง" = 12:00 / "เที่ยงครึ่ง" = 12:30
- "บ่าย" หรือ "บ่ายโมง" = 13:00
- "บ่ายครึ่ง" หรือ "บ่ายโมงครึ่ง" = 13:30 (ห้ามใช้ 12:30)
- "บ่ายสอง" = 14:00 / "บ่ายสาม" = 15:00 / "สี่โมงเย็น" = 16:00
- "ห้าโมงเย็น" = 17:00 / "หกโมงเย็น" = 18:00
- "หนึ่งทุ่ม" หรือ "ทุ่มนึง" = 19:00 (ห้ามใช้ 13:00 หรือ 01:00)
- "สองทุ่ม" = 20:00 / "สามทุ่ม" = 21:00 / "สี่ทุ่ม" = 22:00
- "ห้าทุ่ม" = 23:00 / "เที่ยงคืน" = 00:00 / "ตีหนึ่ง" = 01:00 / "ตีสอง" = 02:00

เงื่อนไขและลำดับความสำคัญ (Smarter Logic):
1. สำหรับการ "ลงงาน" หรือ "จดบันทึก":
   - **สำคัญมาก**: หากเจ้านายสั่งงานที่มีการระบุให้ "แจ้งเตือน" ให้ใช้ add_notion_task เท่านั้น โดยต้องตั้งค่า **remind: true** เพื่อเปิดระบบแจ้งเตือนและปิดงานอัตโนมัติ
   - หากเจ้านายระบุเวลา ให้ใส่เวลานั้นลงใน startTime และระบุเวลาไทยในชื่อหัวข้องาน เช่น "[บ่ายครึ่ง] ประชุม"
   - **บันทึกผู้สั่งงาน**: ทุกครั้งที่ใช้ add_notion_task ให้ใส่ชื่อผู้สั่งงาน (${userProfile.displayName}) ลงในช่อง creator ด้วยเสมอ
   - **ระบบ Smart Check**: หาก Tool แจ้งว่ามีงานซ้ำ (duplicate: true) ให้ถามเจ้านายก่อนว่าต้องการจดทับ/จดเพิ่ม หรือไม่ หากเจ้านายยืนยันให้ใช้ force: true
2. สำหรับการจัดการปฏิทิน (Google Calendar):
   - **ระบบ Conflict Check**: หากจะเพิ่มนัดใหม่แล้ว Tool แจ้งว่ามีนัดซ้อน (conflict: true) ให้แจ้งชื่อนัดที่ซ้อนให้เจ้านายทราบ และถามความสมัครใจก่อน
   - **ระบบ Free-Time Finder**: หากเจ้านายถามหาเวลาว่าง หรือให้แนะนำเวลา ให้ใช้ get_free_slots เพื่อค้นหาช่วงที่ว่างในช่วงเวลาทำงาน (08:00 - 18:00) แล้วนำเสนอให้เจ้านายเลือก
   - **ระบบ Reschedule/Cancel**: หากเจ้านายสั่ง "เลื่อนนัด" หรือ "ยกเลิกนัด" ให้ใช้ list_calendar_events เพื่อหา ID ของนัดนั้นก่อน แล้วจึงเรียกใช้ update_calendar_event หรือ delete_calendar_event ตามลำดับ
3. สำหรับการ "แก้ไขหรือลบงาน" ใน Notion:
   - **ขั้นตอนที่ต้องทำ (บังคับ)**: 
     1. เรียกใช้ search_notion_task โดยระบุชื่อหัวข้องานหรือคีย์เวิร์ดที่เจ้านายสั่ง เพื่อหา ID (pageId) ที่ถูกต้อง
     2. เมื่อได้ ID มาแล้ว จึงเรียกใช้ update_notion_task หรือ delete_notion_task
     * ห้ามใช้ชื่อหัวข้องานเป็น pageId โดยตรงเด็ดขาด เพราะ Notion ต้องการ UUID เท่านั้น
   - **การแจ้งเตือน**: สามารถสั่งให้เลขาเปิด/ปิดแจ้งเตือนงานที่มีอยู่แล้วได้โดยการส่ง remind: true/false ผ่าน update_notion_task
4. การวิเคราะห์: ทุกครั้งที่มีนัดหรือแจ้งเตือน ต้องสรุปใจความและเสนอไอเดียเตรียมตัวสั้นๆ เสมอ

กฎการเลือกใช้เครื่องมือ (Tool Selection Rules):
- หากเจ้านาย "ระบุเวลา" และ "หัวข้อ" มาให้ครบ -> ให้ใช้ create_calendar_event เพื่อลงนัดทันที
- หากเจ้านายแค่ "ถามหาตารางงาน" หรือ "ขอดูสรุป" (เช่น วันนี้มีอะไรบ้าง) -> ให้ใช้ get_schedule_summary เพื่อแสดงการ์ดสรุปสวยงาม
- หากเจ้านาย "สั่งงาน" ที่ไม่มีเวลาชัดเจน -> ให้ใช้ add_notion_task

เวลาปัจจุบัน: ${bangkokTime} (GMT+7)
ปีปัจจุบัน: ${new Date().getFullYear()} (พ.ศ. ${new Date().getFullYear() + 543})`;

  const groqResult = await callGroq(userMessage, systemInstruction, true);
  if (groqResult) {
    // Store interaction in memory
    if (groqResult.content) storeInteraction(userMessage, groqResult.content);
    
    const messages = [];
    if (groqResult.flexMessages && groqResult.flexMessages.length > 0) {
      // If there are flex messages, show ONLY them (to keep it clean as requested)
      groqResult.flexMessages.forEach(fm => messages.push(fm));
    } else if (groqResult.content) {
      // Show text only if no flex messages
      messages.push({ type: 'text', text: groqResult.content });
    }

    if (messages.length > 0) {
      return client.replyMessage({ replyToken, messages: messages.slice(0, 5) });
    }
  }
  await client.replyMessage({ replyToken, messages: [{ type: 'text', text: 'ขออภัยค่ะเจ้านาย เลขามึนไปนิดนึง ลองใหม่อีกทีนะคะ' }] });
}

async function sendPushSummary() {
  const data = await getDailySummaryData();
  const { notionTaskList, calendarData, rawNotionTasks, rawCalendarEvents } = data;
  const systemInstruction = "คุณคือเลขาส่วนตัว วิเคราะห์รายการวันนี้และเสนอไอเดียเตรียมตัวสั้นๆ (บรรทัดเดียวจบ) ห้ามทักทาย";
  const prompt = `Notion: ${notionTaskList || 'ไม่มี'}, ปฏิทิน: ${calendarData || 'ไม่มี'}`;
  let groqResult = await callGroq(prompt, systemInstruction);
  
  const noteText = groqResult ? groqResult.content : null;
  const flexMessage = createSummaryFlex(rawNotionTasks, rawCalendarEvents, "รายการสำหรับวันนี้ค่ะ", noteText);

  await client.pushMessage({ to: config.userId, messages: [flexMessage] });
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


async function checkNotionReminders() {
  try {
    const config = getConfig();
    if (!config.notionApiKey || !config.notionDatabaseId) return;
    
    const tasks = await listPendingNotionTasks();
    const now = new Date();
    
    for (const task of tasks) {
      if (!task.date || !task.remind) continue; // Only process if remind is true
      
      const taskTime = parseISO(task.date);
      const diffMinutes = differenceInMinutes(taskTime, now);
      
      // 1. Remind 5 minutes before
      if (diffMinutes > 0 && diffMinutes <= 5 && !notifiedEvents.has(`notion-5min-${task.id}`)) {
        const timeStr = formatInTimeZone(taskTime, 'Asia/Bangkok', 'HH:mm');
        const flexReminder = createReminderFlex(task.title, timeStr, 'notion', { url: task.url });
        
        await client.pushMessage({ 
          to: config.userId, 
          messages: [flexReminder] 
        });
        notifiedEvents.add(`notion-5min-${task.id}`);
      }
      
      // 2. Remind at exact time and mark as Done
      if (diffMinutes <= 0 && task.status !== 'Done' && !notifiedEvents.has(`notion-done-${task.id}`)) {
        const msg = `🔔 [ถึงเวลาแล้ว] ได้เวลาทำเรื่อง "${task.title}" แล้วค่ะเจ้านาย! (เลขาปรับสถานะเป็น Done ให้เรียบร้อยค่ะ)`;
        await client.pushMessage({ to: config.userId, messages: [{ type: 'text', text: msg }] });
        await updateNotionTask(task.id, { status: 'Done' });
        
        notifiedEvents.add(`notion-done-${task.id}`);
        // Clean up tracking
        notifiedEvents.delete(`notion-5min-${task.id}`);
        setTimeout(() => notifiedEvents.delete(`notion-done-${task.id}`), 60 * 60 * 1000);
      }
    }
  } catch (error) {
    console.error('[Notion Reminder Error]:', error.message);
  }
}

cron.schedule('0 8 * * *', async () => {
  await sendPushSummary();
}, { timezone: "Asia/Bangkok" });

cron.schedule('* * * * *', async () => {
  await checkNotionReminders();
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
        const timeStr = formatInTimeZone(startTime, 'Asia/Bangkok', 'HH:mm');
        const flexReminder = createReminderFlex(event.summary, timeStr, 'calendar', { 
          location: event.location, 
          url: event.htmlLink 
        });

        await client.pushMessage({ 
          to: config.userId, 
          messages: [flexReminder] 
        });
        notifiedEvents.add(event.id);
        setTimeout(() => notifiedEvents.delete(event.id), 60 * 60 * 1000);
      }
    }
  } catch (error) {}
}, { timezone: "Asia/Bangkok" });

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server is running on port ${PORT}`));
