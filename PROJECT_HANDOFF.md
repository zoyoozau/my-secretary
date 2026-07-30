# Secretary Bot — Project Handoff

อัปเดตล่าสุด: 30 กรกฎาคม 2026
Git root: `/Users/zoyoozau/Documents/web/test/secretary-bot`
ฐานก่อนเริ่มงาน reliability รอบล่าสุด: `main` ที่ commit `7becb37`
production reliability deploy แล้วที่ `main` commit `9b2332f` ผ่าน PR #1
สถานะ: งาน P0 เพิ่ม no-cost keep-alive ด้วย Cloudflare Workers Free, startup summary catch-up, cron overlap protection, webhook event dedupe และ Render HTTP health check แล้ว; LINE webhook หลักกับ `Webhook redelivery` เปิดใช้งานและ Verify ถึง Render ผ่านแล้ว; P1 ระยะแรกสำหรับวางแผนการเดินทางด้วย Google Maps Routes API พร้อม deploy; เริ่ม P3 แล้วด้วย Project Brief งานชุมชนแบบมีโครงสร้าง

## 1. เป้าหมายของผลิตภัณฑ์

โปรเจกต์นี้คือ “เลขาหมู” ผู้ช่วยส่วนตัวที่คุยผ่าน LINE แบบเดิม เป้าหมายไม่ใช่แค่รับคำสั่ง แต่ต้องช่วยให้ชีวิตและงานเบาลงด้วยการ:

- มองงานและนัดที่กำลังมา แล้วช่วยวางแผนล่วงหน้า
- คิดเรื่องการเดินทาง เวลาเผื่อ สิ่งที่ต้องเตรียม และสิ่งที่ควรจอง
- ลงนัด เตือนความจำ จัดงาน และช่วยคิดงาน
- เรียนรู้จากสิ่งที่เจ้านายสอนระหว่างคุย เช่น คนสำคัญ รูปแบบการทำงาน ความชอบ และบริบทของแต่ละโครงการ
- ช่วยงานชุมชนเป็นพิเศษ ทั้งการของบประมาณ การพึ่งตนเอง อาหารจากวัตถุดิบพื้นบ้าน ความสุขของคนในชุมชน และกิจกรรม/การเล่นของเด็ก

หลักสำคัญ: AI ต้องแยก “ข้อมูลที่รู้จริง” ออกจาก “สิ่งที่คาดเดา” โดยเฉพาะเวลาเดินทาง ค่าใช้จ่าย และข้อกำหนดการยื่นงบ

## 2. สิ่งที่ระบบทำได้ในปัจจุบัน

### LINE

- รับ text, audio, image และ postback จาก Flex Message
- ผู้ใช้ LINE ทุกคนใช้ Calendar, memory, การวางแผนเดินทาง, รูป/เสียง และ Project Brief ชุดกลางเดียวกันได้
- งาน Notion แยกตามผู้ใช้โดยอัตโนมัติ: เพิ่ม ดู ค้นหา แก้ไข ลบ และกด Done ได้เฉพาะงานของ LINE account ตัวเอง โดยใช้ LINE user ID เป็นคีย์ถาวรและชื่อเล่น LINE เป็นชื่อแสดง/ตัวช่วยย้ายงานเก่า
- `LINE_USER_ID` ไม่ใช่ access control แล้ว แต่เป็นผู้รับตั้งต้น/สำรองของสรุปประจำวันและ Calendar reminder; ระบบเก็บสมาชิกแจ้งเตือนจาก follow/message/postback ใน durable runtime state และพยายาม sync friend list จาก LINE API
- daily summary และ Calendar reminder ส่งแยกแต่ละ LINE user ID; summary ของแต่ละคน query งาน Notion เฉพาะเจ้าของ จึงไม่ broadcast งานส่วนตัวของบัญชีหนึ่งให้อีกบัญชี
- การ sync friend list ทั้งหมดผ่าน LINE API ใช้ได้เฉพาะ Official Account แบบ verified/premium ตามข้อกำหนด LINE; บัญชีที่ใช้ endpoint นี้ไม่ได้จะอาศัย webhook และ `LINE_USER_ID` ดังนั้นเพื่อนเก่าต้องส่งข้อความหรือกดปุ่มกับบอทอย่างน้อยหนึ่งครั้งหลัง deploy เพื่อให้ถูกบันทึก
- ตอบเป็น persona เลขาผู้หญิง สุภาพ กระชับ ใช้ `ค่ะ/คะ`
- มี Flex Message สำหรับสรุปงาน นัดหมาย การเตือน นัดซ้อน เวลาว่าง และผลการบันทึก

### Google Calendar

- ดูรายการนัดในช่วงที่กำหนด
- เพิ่มนัด พร้อม `location` และ `description`
- ตรวจนัดซ้อน และให้กดยืนยันก่อนสร้างนัดที่ซ้อน
- หาเวลาว่างช่วง 08:00–18:00
- เลื่อนและลบนัดผ่านปุ่ม โดยรักษาระยะเวลานัดเดิมและไม่ทำชื่อ สถานที่ รายละเอียด หรือผู้เข้าร่วมเดิมหาย
- เตือนก่อนนัด 15 นาที
- รองรับ calendar ที่เลือกผ่าน `SELECTED_CALENDAR_ID`

### Notion

- เพิ่ม ค้นหา แก้ไข ลบ และปิดงาน โดยทุก flow จากบทสนทนาตรวจ LINE identity
- แสดงงานค้างในสรุปประจำวัน
- คำถามงานค้างกรองด้วย `LINE User ID` จึงไม่ขึ้นกับอุปกรณ์หรือการเปลี่ยนชื่อเล่น และตรวจ ownership ซ้ำก่อนกด Done
- งานเก่าที่ยังไม่มี `LINE User ID` จะจับคู่ `Author` กับชื่อเล่น LINE แบบตรงตัวในการถามครั้งแรก แล้วบันทึก LINE user ID ลงงานนั้นอัตโนมัติ
- เตือนก่อนเวลางาน 5 นาทีและเมื่อถึงเวลาไปยัง LINE account เจ้าของงาน; งานเก่าที่ยังไม่มี `LINE User ID` จะข้าม reminder เพื่อไม่ส่งข้อมูลผิดคน
- จะไม่ปิดงานเป็น Done อัตโนมัติอีกต่อไป เจ้าของงานต้องกด `เสร็จแล้ว`

### AI / สื่อ

- Groq chat completion พร้อม local tool calling
- ลำดับโมเดล text ปรับผ่าน `GROQ_TEXT_MODELS`
- เสียงใช้ Whisper และรูปใช้ multimodal model ที่ตั้งผ่าน environment
- parser แบบไม่ใช้ AI รองรับคำสั่งเพิ่มนัดรูปแบบ `วันที่ ... เวลา HH.MM-HH.MM` แต่จะทำงานเฉพาะประโยคที่มีเจตนา “เพิ่ม/จด/ลงนัด” ชัดเจน

### หน่วยความจำที่สอนได้

- ใช้ `lib/memory.js` เก็บ “ข้อเท็จจริงที่คัดแล้ว” ผ่าน storage abstraction
- AI มีเครื่องมือ `remember_user_fact`, `list_user_memory`, `forget_user_fact`
- รองรับประโยคแนว “จำไว้ว่าคุณเอชอบสรุปสั้นๆ”, “จำอะไรเกี่ยวกับโครงการนี้ได้บ้าง”, “ลืมเรื่อง...”
- ปฏิเสธการเก็บ API key, token, password และ OTP
- local development ใช้ `data/memory.json` ซึ่งถูก ignore จาก Git
- Render Free ใช้ Upstash Redis เมื่อมี `UPSTASH_REDIS_REST_URL` และ `UPSTASH_REDIS_REST_TOKEN`; ไม่ต้องใช้ disk path
- หากไม่มี Upstash ระบบยังรองรับ `MEMORY_FILE_PATH` และ `RUNTIME_STATE_FILE_PATH` สำหรับ host ที่มี persistent disk

### การวางแผนเดินทาง (P1 เริ่มต้น)

- สอนบ้าน สำนักงาน หรือจุดเริ่มต้นปกติผ่านบทสนทนาได้ โดย AI เก็บใน memory หมวด `location`
- tool `plan_travel` คำนวณเวลาจากต้นทางไปปลายทางด้วย Google Maps Routes API เมื่อมีต้นทาง ปลายทาง และเวลาที่ต้องถึงครบ
- รถยนต์และมอเตอร์ไซค์ใช้ `TRAFFIC_AWARE`; ขนส่งสาธารณะส่งเวลาที่ต้องถึงให้ provider โดยตรง
- บวกเวลาเผื่อเริ่มต้น 15 นาที (กำหนดเองได้ 0–180 นาที) แล้วแสดงเวลาที่ควรออก ระยะเวลา ระยะทาง แหล่งข้อมูล เวลาตรวจ และช่วงเวลาที่ใช้ประเมิน
- ตอบเป็น LINE Flex พร้อมปุ่มเปิดเส้นทาง; หากขาดต้นทางหรือยังไม่ตั้ง Routes API จะบอกข้อมูลที่ขาดและไม่เดาเวลา
- ยังไม่คำนวณ travel plan อัตโนมัติใน daily summary/reminder และยังไม่ทำรายการจองหรือรายการที่มีค่าใช้จ่าย

### ผู้ช่วยงานชุมชน (P3 เริ่มต้น)

- สร้างและเติม Project Brief ผ่านบทสนทนาได้โดยใช้ชื่อโครงการเดิม
- brief เก็บแบบมีโครงสร้าง 8 หัวข้อ: พื้นที่ กลุ่มเป้าหมาย ปัญหา ภูมิปัญญา/วัตถุดิบในพื้นที่ งบประมาณ ผู้มีส่วนได้ส่วนเสีย ตัวชี้วัด และกำหนดส่ง
- เรียกดู brief และหัวข้อที่ยังขาดได้ เลขาจะถามข้อมูลต่อโดยไม่เดาพื้นที่ งบ ผู้เกี่ยวข้อง ตัวชี้วัด หรือกำหนดส่ง
- ข้อมูลเก็บใน `lib/memory.js` และ backend เดิม (Upstash production / JSON local) พร้อมอ่านข้อมูล memory version 1 เดิมได้
- Project Brief ใช้การป้องกัน credentials แบบเดียวกับ teachable memory
- workflow ของบประมาณ, ฐานคน/หน่วยงาน, template เฉพาะหัวข้อ และ web research พร้อมอ้างอิงยังไม่ได้ทำ

GitNexus และ MemPalace ถูกถอดออกทั้งหมดแล้ว ไม่มี CLI, config หรือไฟล์ entity เหลือในโปรเจกต์ และห้ามเพิ่มกลับมา

## 3. ภาพรวมสถาปัตยกรรม

```mermaid
flowchart LR
    U["ผู้ใช้หลายคนผ่าน LINE"] --> W["Express /webhook"]
    W --> R["Intent routing + Groq tools"]
    R --> C["Google Calendar"]
    R --> N["Notion Tasks"]
    R --> M["Memory: Upstash production / JSON local"]
    R --> D["Runtime state: Upstash production / JSON local"]
    C --> F["LINE Flex / reply / push"]
    N --> F
    M --> R
    CF["Cloudflare Worker Cron ทุก 10 นาที"] --> P["GET /ping"]
    P --> W
    G["GitHub Action 08:05 fallback"] --> S["Summary + reminders per LINE user"]
    I["Internal node-cron 08:00 + startup catch-up"] --> S
    S --> C
    S --> N
    S --> F
```

เส้นทางหลักอยู่ใน `server.js` ซึ่งยังเป็น monolith ขนาดใหญ่ แต่สร้างผ่าน `createSecretaryBot()` และ inject services ได้แล้ว จึงทดสอบ flow โดยไม่เปิด cron หรือเรียก API จริงได้ ควรค่อยแยก routes/services ในรอบ refactor ถัดไปโดยใช้ integration tests ปัจจุบันคุม regression

## 4. แผนที่ไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `server.js` | Factory ของ Express webhook, Groq tools, intent routing, cron, summary และ reminders |
| `index.js` | CLI ชื่อ `moo` สำหรับ config, Google OAuth และ Rich Menu |
| `lib/calendar.js` | Google OAuth และ Calendar CRUD/query |
| `lib/notion.js` | Notion task CRUD/search และ startup schema validation |
| `lib/memory.js` | หน่วยความจำที่ผู้ใช้สอนและ Project Brief งานชุมชนแบบมีโครงสร้าง รองรับ Upstash/JSON |
| `lib/travel.js` | Google Maps Routes provider และการคำนวณเวลาออกเดินทาง/เวลาเผื่อ |
| `lib/runtime-config.js` | fail-fast validation ของ production environment |
| `lib/runtime-state.js` | state ถาวรของ confirmation และ delivery idempotency รองรับ Upstash/JSON |
| `lib/intent.js` | static parser สำหรับคำสั่งเพิ่มนัดที่ชัดเจน |
| `lib/flex.js` | ตัวสร้าง LINE Flex Messages |
| `lib/line.js` | LINE push และ Rich Menu setup/delete |
| `lib/config.js` | รวม environment กับ `~/.secretary_config.json` โดย environment มีสิทธิ์สูงกว่า |
| `.github/workflows/daily_notify.yml` | fallback เรียกสรุป 08:05 พร้อม `CRON_SECRET` |
| `.github/workflows/keep_alive.yml` | probe server แบบ manual เท่านั้น เพื่อไม่ใช้ GitHub Actions minutes จำนวนมาก |
| `ops/cloudflare-keepalive.mjs` | Cloudflare Worker ที่ตรวจ `GET /ping`, retry และรองรับ scheduled event |
| `wrangler.keepalive.jsonc` | source-of-truth สำหรับ deploy Worker และ Cron ทุก 10 นาที |
| `test/*.test.js` | unit/integration tests โดย mock LINE, Google, Notion และ Groq |
| `.env.example` | รายการ environment variables โดยไม่มี secret |

## 5. Environment และระบบภายนอก

อย่าแสดงหรือ commit ค่าจาก `.env` หรือ `~/.secretary_config.json`

| ตัวแปร | จำเป็น | ใช้ทำอะไร |
|---|---:|---|
| `LINE_CHANNEL_ACCESS_TOKEN` | ใช่ | LINE reply/push |
| `LINE_CHANNEL_SECRET` | ใช่ | ตรวจลายเซ็น webhook |
| `LINE_USER_ID` | ใช่ | ผู้รับตั้งต้น/สำรองของสรุปประจำวันและ Calendar reminder; ไม่ได้จำกัดสิทธิ์ใช้งานบอท |
| `LINE_NOTION_USER_MAP` | ไม่ | legacy-name override เมื่อ `Author` ของงานเก่าไม่ตรงกับชื่อเล่น LINE ปัจจุบัน; flow ปกติไม่ต้องตั้ง |
| `GROQ_API_KEY` | ใช่สำหรับ AI | chat, voice, image |
| `GROQ_TEXT_MODELS` | แนะนำ | fallback list คั่นด้วย comma |
| `GROQ_VISION_MODEL` | แนะนำ | โมเดลวิเคราะห์รูป |
| `GROQ_TRANSCRIPTION_MODEL` | แนะนำ | โมเดลถอดเสียง |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKENS` | ใช้ Calendar | OAuth credentials/tokens |
| `SELECTED_CALENDAR_ID` | แนะนำ | calendar เป้าหมาย; default `primary` |
| `GOOGLE_MAPS_API_KEY` | ใช้ travel planning | API key ที่เปิด Google Maps Routes API; หากไม่ตั้ง flow อื่นยังทำงานได้ |
| `NOTION_API_KEY`, `NOTION_DATABASE_ID` | ใช้ Notion | task database |
| `CRON_SECRET` | ใช่บน production | ป้องกัน `/trigger-summary`; ต้องตั้งค่าเดียวกันใน GitHub Actions secret |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | แนะนำบน Render Free | เก็บ memory, confirmation และ delivery state แบบถาวร; ต้องตั้งทั้งคู่และใช้ standard write token |
| `MEMORY_FILE_PATH` | file backend เท่านั้น | path บน persistent disk; ไม่ต้องตั้งเมื่อใช้ Upstash |
| `RUNTIME_STATE_FILE_PATH` | file backend เท่านั้น | path ของ durable state; ไม่ต้องตั้งเมื่อใช้ Upstash |
| `NODE_ENV=production` | production | บังคับให้ summary endpoint ต้องมี secret |

`GEMINI_API_KEY` ที่อาจยังอยู่ใน `.env` เป็นค่า legacy และโค้ด runtime ปัจจุบันไม่ได้ใช้

### Production reliability/notification setup (ตั้งค่า 28 กรกฎาคม และยืนยัน LINE redelivery 30 กรกฎาคม 2026)

การตั้งค่าชุดนี้ออกแบบให้ไม่มี recurring service ใหม่ที่เสียเงิน และให้มีหลายชั้นป้องกันแทนการพึ่ง process เดียว:

#### Render

- Web Service `my-secretary` ใช้แผน Free, region Oregon, deploy จาก branch `main` แบบ Auto-Deploy และ start ด้วย `npm start`
- production commit ที่ตรวจแล้วคือ `9b2332f` (`Harden free-tier notification reliability (#1)`)
- public health/keep-alive endpoint คือ `GET https://my-secretary-vila.onrender.com/ping` และต้องตอบข้อความ `pong` พร้อม HTTP 200
- Render Health Check Path ตั้งเป็น `/ping`
- memory, pending confirmations, subscriber registry และ delivery dedupe เก็บใน Upstash ผ่าน environment ที่ Render; ห้ามคัดลอกค่า token ลงเอกสาร

#### Cloudflare Workers Free

- Worker ชื่อ `secretary-bot-keepalive` ใช้ Workers Free ที่บัญชียืนยันเป็นแผน $0
- production URL คือ `https://secretary-bot-keepalive.pjh-th.workers.dev`
- Cron Trigger คือ `*/10 * * * *` หรือทุก 10 นาที ใช้ประมาณ 144 scheduled invocations/วัน
- scheduled handler เรียก Render `/ping`, ตรวจทั้ง HTTP 2xx และ body `pong`, retry หลัง 5 และ 15 วินาทีเมื่อรอบก่อนล้มเหลว
- `GET /health` เป็น manual end-to-end probe จาก Cloudflare ไป Render; endpoint อื่นตอบ 404
- source-of-truth อยู่ที่ `ops/cloudflare-keepalive.mjs` และ `wrangler.keepalive.jsonc`

#### GitHub Actions

- `.github/workflows/daily_notify.yml` เปิดใช้งานแล้ว: schedule `5 1 * * *` หรือ 08:05 Asia/Bangkok วันละครั้ง เป็น fallback ของ internal cron
- daily workflow เรียก `GET /trigger-summary` ผ่าน HTTPS พร้อม `x-cron-secret`; secrets ที่ต้องมีใน repo คือ `SERVER_URL` และ `CRON_SECRET`
- `.github/workflows/keep_alive.yml` เปิดใช้งานแต่เป็น `workflow_dispatch` แบบ manual-only ไม่มี schedule ทุก 10 นาที เพื่อไม่ใช้ private-repository Actions minutes จำนวนมาก
- ทั้งสอง workflow มี strict secret/HTTPS validation, timeout, retry และ concurrency guard
- manual production runs หลัง merge ผ่านทั้ง Keep Alive run `30342730162` และ Daily Notification run `30342730310`

#### Scheduler และ idempotency ในแอป

- internal daily summary ทำงานเวลา 08:00 Asia/Bangkok
- เมื่อ process เริ่มระหว่าง 08:00 ถึงก่อน 12:00 จะทำ startup catch-up; durable summary key ป้องกันการส่งซ้ำในวันเดียวกัน
- Notion และ Calendar reminders ตรวจทุกหนึ่งนาที
- cron ทุกตัวใช้ `noOverlap` ร่วมกับ application-level lock; failure ปลด lock เพื่อให้รอบถัดไป retry ได้
- LINE push ใช้ deterministic retry key และ durable delivery state ใน Upstash
- LINE webhook event ที่มี `webhookEventId` ใช้ SHA-256 scoped durable key และ in-flight map เพื่อข้าม event เดิมหลังประมวลผลสำเร็จ

#### LINE Messaging API

- Provider คือ `เลขา` และ Messaging API channel คือ `เลขาหมู`
- วันที่ 28 กรกฎาคม 2026 ตรวจผ่าน Messaging API ทางการแล้วว่า webhook endpoint ถูกตั้งเป็น `https://my-secretary-vila.onrender.com/webhook` และ `active=true` (`Use webhook` เปิดอยู่)
- ยิง `POST /v2/bot/channel/webhook/test` จาก LINE Platform ถึง production แล้วได้ `success=true`, target HTTP 200, reason `OK`
- วันที่ 30 กรกฎาคม 2026 หน้า channel ใน LINE Developers Console กลับมาเข้าได้แล้ว และเปิด `Webhook redelivery` หลังยืนยันคำเตือนเรื่อง event ซ้ำ/ลำดับ event
- หลังเปิด redelivery กด `Verify` ใน Messaging API tab แล้ว LINE แสดง `Success`; สถานะสุดท้ายคือ `Use webhook=true` และ `Webhook redelivery=true`
- `Error statistics aggregation` ยังปิดอยู่; ไม่กระทบการรับ webhook หรือ redelivery
- ฝั่งโค้ดรองรับ `webhookEventId`/`deliveryContext.isRedelivery` และมี integration test ป้องกัน event ซ้ำแล้ว

### Notion database schema ที่โค้ดคาดหวัง

| Property | Type | จำเป็นต่อ flow |
|---|---|---:|
| `Task` | Title | ใช่ |
| `Status` | Select: `To Do`, `Done`; แนะนำ `In Progress` | ใช่ (`In Progress` เป็น optional) |
| `Priority` | Select: `Low`, `Medium`, `High` | ใช่ |
| `Description` | Rich text | ใช่ในโค้ดปัจจุบัน |
| `Author` | Rich text | ใช่ตอนสร้างงาน |
| `LINE User ID` | Rich text | ใช้แยกเจ้าของงานแบบถาวร; startup จะสร้าง property นี้อัตโนมัติหากยังไม่มี |
| `Created At` | Date | ใช่ตอนสร้างงาน |
| `Date` | Date | ใช้กำหนดเวลาเตือน |
| `Remind` | Checkbox | ใช้เปิด reminder |

หาก property/type หรือตัวเลือกที่ flow จำเป็นต้องใช้ไม่ตรง startup จะหยุดพร้อมแจกแจงสิ่งที่ต้องแก้ โดยไม่แสดง credentials; `In Progress` ที่ไม่มี flow อัตโนมัติใช้เป็นเพียง startup warning

## 6. การแก้ไขสำคัญในรอบนี้

- ถอด GitNexus/MemPalace และเปลี่ยนเป็น teachable JSON memory ที่ใช้งานกับ AI จริง
- แก้ memory เดิมที่อ่าน context แล้วไม่ได้ส่งเข้า system prompt
- เปลี่ยน owner-only authorization เป็น shared access: ผู้ใช้ LINE ทุกคนใช้ Calendar, memory, travel, รูป/เสียง และ Project Brief กลางร่วมกัน
- ป้องกัน `/trigger-summary` ด้วย `CRON_SECRET`; production จะไม่ start หากยังไม่ตั้ง secret
- query Calendar ตามช่วงวันที่จริง แทนการอ่านเพียง 20 นัดแรกจากปัจจุบัน
- แก้การเลื่อนนัดให้ใช้ patch และดึงชื่อจริงจาก Calendar จึงไม่ตัดชื่อเหลือ 10 ตัวอักษรหรือทำ metadata อื่นหาย
- ทำ confirmation ของนัดซ้อนให้กดแล้วสร้างนัดเดิมได้จริง
- รองรับ location/description ตอนสร้างนัด เพื่อใช้ต่อยอดการวางแผนเดินทาง
- หยุด auto-Done งาน Notion และเพิ่มปุ่ม Done ใน reminder
- ป้องกัน static parser สร้างนัดจากประโยคคำถาม และเลื่อนวันที่ที่ผ่านแล้วไปเดือนถัดไป
- เปลี่ยน Groq vision model เก่าที่เลิกให้บริการ และทำโมเดลทั้งหมด configurable
- ปิดการรั่วของ secret ใน `check-google.js`
- ทำ `force-refresh.js` ให้ตรวจ Calendar แบบ read-only ไม่สร้างนัดทดสอบโดยไม่จำเป็น
- แก้ Rich Menu cleanup และใช้ API ยกเลิก default menu ที่ถูกต้อง
- อัปเดต dependencies จน `npm audit --omit=dev` เหลือ 0 vulnerabilities ณ วันที่ในเอกสาร
- เพิ่ม startup validation สำหรับ Notion schema, production config, memory file และ runtime state
- ย้าย pending conflict confirmation, daily summary และ reminder dedupe จาก RAM ไป durable backend
- เพิ่ม Upstash Redis backend สำหรับ Render Free; confirmation ใช้ key ที่มี TTL และ consume แบบ atomic ส่วน local development ยังใช้ atomic JSON
- เริ่ม P1: เพิ่ม Google Maps Routes provider, `plan_travel` tool, memory หมวด `location` และ Flex card ที่บอกเวลาออก/เวลาเผื่อ/แหล่งข้อมูล
- แก้ intent routing ไม่ให้คำว่า “เดินทางพรุ่งนี้” ถูกตีความเป็นคำขอดู summary เพราะ substring `งาน`
- ใช้ LINE retry key แบบ deterministic ป้องกัน push ซ้ำแม้ process หยุดหลัง LINE รับข้อความแต่ก่อนบันทึกสถานะ
- ทำ `server.js` เป็น factory ที่ inject LINE, Google, Notion และ Groq mocks ได้
- เพิ่ม static check และ tests 52 รายการ รวม Upstash persistence/fallback, shared Calendar, LINE identity/legacy migration/Notion isolation ทุก mutation, cron auth, integration flow เพิ่มนัด นัดซ้อน เลื่อนนัด Groq→Notion/Project Brief, summary/reminder restart และ startup
- เริ่ม P3: เพิ่ม Project Brief งานชุมชนแบบมีโครงสร้างใน memory schema version 2, รองรับ migration ตอนอ่าน version 1, เติมข้อมูลทีละหัวข้อ, ค้นหา และรายงานหัวข้อที่ยังขาดผ่าน Groq tools
- เปลี่ยน multi-user Notion backlog เป็นอัตโนมัติ: ใช้ `event.source.userId` เป็น identity, ใช้ชื่อเล่นจาก LINE profile เป็น `Author`, สร้าง `LINE User ID` ใน schema อัตโนมัติ และ migrate งานเก่าจาก `Author` ครั้งแรก
- เปิด Calendar และ postback สำหรับนัดหมายให้ทุกผู้ใช้ใช้ฐานเดียวกัน; คำถามที่ระบุเฉพาะ “งานค้าง” ยังตอบเฉพาะงานของผู้ถามโดยไม่ปน Calendar
- ปิดช่องข้ามผู้ใช้ของ Notion: search/update/delete/Done ตรวจ ownership ทุกบัญชีรวมถึง `LINE_USER_ID`; reminder งานส่งตรง `LINE User ID` ของเจ้าของงาน
- สรุปอัตโนมัติที่ส่งรายผู้รับแสดง Calendar กลางและเฉพาะงาน Notion ของ LINE ID ผู้รับ ไม่รวมงานของผู้ใช้อื่น
- แก้ Notion query สำหรับ LINE identity + legacy `Author`: แยก query งานของ `LINE User ID` และงานเก่าที่ `LINE User ID` ว่างออกเป็นคนละ request เพื่อไม่ชน Notion API validation ของ nested compound filter ตอนเพิ่มงาน/ดูงานค้าง
- เก็บ LINE notification subscribers ใน runtime state ทั้ง file/Upstash จาก follow/message/postback และลบเมื่อได้รับ unfollow
- ตอน startup และก่อน daily summary พยายามดึง friend list ทุกหน้าจาก LINE API; หาก account ใช้ endpoint นี้ไม่ได้จะ fallback เป็น subscriber ที่เก็บจาก webhook โดยไม่ทำให้บอทหยุด
- ส่ง daily summary แยกต่อผู้รับพร้อม query Notion ตาม LINE identity และส่ง Calendar reminder ของปฏิทินกลางให้ subscriber ทุกคน โดยยัง dedupe/retry แยกต่อผู้รับ
- เพิ่ม log แยกที่มาของ summary ระหว่าง internal 08:00 schedule กับ authorized HTTP `/trigger-summary` (บันทึก user-agent แบบจำกัดความยาวและไม่บันทึก secret)
- สืบเหตุ outage วันที่ 24–28 กรกฎาคม: Render Oregon มี incident วันที่ 24 กรกฎาคม, service แบบ Free sleep หลังไม่มี request 15 นาที, และ GitHub workflows ทั้ง daily/keep-alive ถูกปิดแบบ manual ตั้งแต่เดือนพฤษภาคม; manual deploy วันที่ 27 กรกฎาคมใช้ commit เดิมแต่ทำให้ process/cron เริ่มใหม่ จึงกลับมาทำงานโดยไม่ใช่เพราะมี code fix
- ย้าย recurring keep-alive ออกจาก private-repo GitHub Actions ไป Cloudflare Workers Free ทุก 10 นาที เพราะ GitHub คิดขั้นต่ำหนึ่งนาทีต่องานและรอบเดิมอาจใช้ประมาณ 4,320 นาที/เดือน; daily GitHub fallback เหลือวันละครั้ง
- เพิ่ม startup catch-up สำหรับ daily summary ตั้งแต่ 08:00 ถึงก่อน 12:00 Asia/Bangkok โดยใช้ durable delivery dedupe เดิม จึงตามส่งได้เมื่อ process เพิ่งตื่นหรือ restart หลัง 08:00
- เพิ่ม `noOverlap` และ application-level lock ให้ cron summary/reminders พร้อม log start/completed/error และปลด lock หลัง failure เพื่อให้รอบถัดไป retry ได้
- dedupe LINE `webhookEventId` ผ่าน durable state และ in-flight map เพื่อรองรับ webhook redelivery โดยไม่สร้าง Calendar/Notion ซ้ำเมื่อ event เดิมประมวลผลสำเร็จแล้ว
- เปิด Render HTTP Health Check Path เป็น `/ping`
- อัปเดต `gaxios` เป็น 7.3.0 ผ่าน npm override รุ่น major เดิม เพื่อตัด vulnerable `rimraf/glob/minimatch/brace-expansion` chain และทำให้ production audit กลับเป็น 0 vulnerabilities
- แก้ diagnostic Google ไม่ให้พิมพ์แม้แต่บางส่วนของ OAuth client ID/secret

## 7. สิ่งที่ยังไม่สมบูรณ์และ roadmap

### P0 — ทำให้ production เชื่อถือได้

ฝั่งโค้ดเสร็จแล้ว:

1. ตรวจ Notion schema ตอน startup พร้อมข้อความบอก property/type/select option ที่ขาด
2. มี integration tests โดย mock LINE, Google Calendar, Notion และ Groq
3. daily summary, reminders และ pending conflict confirmation ใช้ durable state; LINE push ใช้ retry key
4. production fail fast หากขาด `CRON_SECRET`, persistent backend หรือ integration config ตั้งมาไม่ครบ
5. รองรับ Render Free + Upstash โดยไม่ต้อง mount disk
6. daily summary และ Calendar reminder รองรับหลาย LINE account แบบไม่ปนงาน Notion ส่วนตัว; deploy และ smoke test production ผ่านแล้ว

สถานะงานปฏิบัติการ:

1. Render มี `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` และ `CRON_SECRET` แล้ว
2. GitHub Actions มี repository secrets `CRON_SECRET` และ `SERVER_URL` แล้ว
3. deploy log ยืนยันว่า memory และ runtime state เชื่อม Upstash สำเร็จ
4. deploy แรกหยุดเพราะ Notion ไม่มี optional status `In Progress`; follow-up patch เปลี่ยนเป็น warning โดยยัง fail-fast สำหรับ `To Do`, `Done`, properties และ types ที่จำเป็น
5. หลัง follow-up deploy ต้องตรวจ `/ping` และ smoke test LINE memory/Calendar/Notion โดยไม่สร้างข้อมูลทดสอบที่ไม่จำเป็น
6. deploy multi-recipient notification `26c1e60` ขึ้น live วันที่ 5 กรกฎาคม 2026; `/ping` ตอบ HTTP 200, Upstash memory/runtime state พร้อม และ Notion schema ผ่าน
7. startup log ยืนยันว่า LINE followers endpoint ตอบ HTTP 403 จึง fallback เป็น webhook subscriber registry; ทุกบัญชีเก่าที่ต้องการรับแจ้งเตือนต้องส่งข้อความหรือกดปุ่มกับบอทอย่างน้อยหนึ่งครั้งหลัง deploy นี้
8. วันที่ 28 กรกฎาคม 2026 สร้าง `secretary-bot-keepalive` บน Cloudflare Workers แผน Free, ตั้ง Cron `*/10 * * * *`, deploy source ตรงกับ `ops/cloudflare-keepalive.mjs` และทดสอบทั้ง `GET /health` กับ scheduled handler ผ่าน
9. Render ตั้ง Health Check Path เป็น `/ping`; Cloudflare Worker และ Render `/ping` ตอบ HTTP 200 หลัง deploy
10. GitHub workflows เปิดใช้งานแล้ว: daily schedule วันละครั้งเวลา 08:05 และ keep-alive เป็น manual-only; manual run หลัง merge ผ่านทั้งสองงาน
11. LINE webhook endpoint ตรง production, `Use webhook` และ `Webhook redelivery` เปิดแล้ว; official API test ได้ HTTP 200 และ Verify ใน LINE Developers Console แสดง `Success`

### P1 — เลขาที่วางแผนการเดินทางจริง

1. เริ่มแล้ว: สอน “จุดเริ่มต้นปกติ” เช่น บ้าน/สำนักงาน และเก็บเป็น memory หมวด `location`; ถัดไปควรเพิ่มคำสั่งตรวจ/เลือก default เมื่อมีหลายต้นทาง
2. เริ่มแล้ว: เพิ่ม Google Maps Routes API provider และ `plan_travel`; ถัดไปควรผูกกับ `event.location` แบบเลือกนัดโดยตรงและรองรับ Place ID เพื่อลดความกำกวมของ address
3. เริ่มแล้ว: มี travel buffer และเวลาที่ควรออก พร้อมแหล่งข้อมูล/เวลาตรวจ; ถัดไปควรพิจารณาคำนวณซ้ำใกล้เวลาออกและแจ้งเตือนแบบ dedupe
4. แยก checklist ของนัด: เอกสาร คนที่ต้องติดต่อ ของที่ต้องเตรียม และ deadline การจอง
5. เพิ่มคำสั่งยืนยันก่อนทำรายการภายนอกที่มีค่าใช้จ่าย ระบบยังไม่ควรจองตั๋ว/ที่พักเอง

### P2 — เรียนรู้จากการคุยให้เก่งขึ้น

1. เพิ่มหน้า/คำสั่งตรวจ แก้ และ pin memory โดยไม่ต้องรู้ ID
2. แยก memory เป็น Person, Organization, Project, Preference และ Working Rule
3. เพิ่มความสัมพันธ์ เช่น “คุณเอเป็นผู้ประสานงานโครงการ X และชอบรับเอกสารก่อน 3 วัน”
4. ทำ extraction แบบเสนอให้ยืนยันสำหรับข้อสรุปที่ AI อนุมานเอง ไม่บันทึก inference เป็น fact ทันที
5. พิจารณาย้าย memory ไปฐานข้อมูลถาวรเมื่อข้อมูลโตหรือมีหลาย instance

### P3 — ผู้ช่วยงานชุมชน

1. เสร็จระยะแรก: สร้าง/เติม/ค้น Project Brief มาตรฐานได้แล้ว ครบ schema พื้นที่ กลุ่มเป้าหมาย ปัญหา ภูมิปัญญา/วัตถุดิบในพื้นที่ งบ ผู้มีส่วนได้ส่วนเสีย ตัวชี้วัด และกำหนดส่ง พร้อมบอกหัวข้อที่ยังขาด; ถัดไปควรเพิ่มการเปลี่ยนชื่อ/ลบ brief และ confirmation เมื่อชื่อใกล้เคียงกัน
2. ทำ workflow ของบประมาณ: opportunity → eligibility → เอกสาร → budget → approval → reporting
3. เก็บฐานคน/หน่วยงานและบทเรียนจากโครงการเดิม
4. เพิ่ม template สำหรับอาหารพื้นบ้าน การพึ่งตนเอง ความสุขชุมชน และกิจกรรมเด็ก
5. หากต้องค้นข้อมูลทุนหรือกฎล่าสุด ต้องมี web research พร้อมอ้างอิงและวันที่ตรวจ ไม่ใช้ความจำโมเดลล้วน

## 8. คำสั่งพัฒนาและตรวจสอบ

ต้องใช้ Node.js 22 ขึ้นไป (`@line/bot-sdk` รุ่นปัจจุบันกำหนด Node 22)

```bash
cd /Users/zoyoozau/Documents/web/test/secretary-bot
npm ci
npm run check
npm test
npm audit --omit=dev
npm start
```

ผลตรวจล่าสุด:

- `npm run check` ผ่าน
- `npm test` ผ่าน 64/64
- `npm audit --omit=dev` พบ 0 vulnerabilities
- Cloudflare Worker `GET /health` เรียก Render `/ping` จริงและตอบ HTTP 200
- Cloudflare scheduled handler ถูก trigger จาก dashboard และจบโดยไม่มี error
- Google OAuth token refresh และ Calendar list แบบ read-only ผ่านหลัง gaxios override โดยไม่พิมพ์ค่า credential
- LINE Messaging API ยืนยัน webhook endpoint/active state และ webhook test จาก LINE Platform ถึง Render ได้ HTTP 200
- วันที่ 30 กรกฎาคม 2026 เปิด LINE `Webhook redelivery` แล้วและ Verify จาก LINE Developers Console ได้ `Success`; durable `webhookEventId` dedupe tests ผ่านอยู่แล้ว
- GitHub Actions manual smoke test หลัง merge ผ่านทั้ง Daily Notification และ Manual Keep Alive Probe; Render log แสดง daily summary ประมวลผลผู้รับ 2 รายโดยไม่มี delivery error
- หลังแก้ Notion nested filter รอบนี้ รัน `npm run check`, `npm test` และ `npm audit --omit=dev` ผ่านทั้งหมด
- หลังเพิ่ม multi-recipient notification รอบนี้ รัน `npm run check`, `npm test` และ `npm audit --omit=dev` ผ่านทั้งหมด
- integration test เปิด server ชั่วคราวหลังผ่าน Notion startup validation และตรวจ `GET /ping` ได้ `pong` แล้วปิด server
- local smoke test เรียก Google Maps Routes API จริงหนึ่งครั้งด้วยสถานที่สาธารณะ ผ่านแบบ `TRAFFIC_AWARE` โดยไม่แสดง key และไม่เปลี่ยนข้อมูล Calendar/Notion/LINE
- ยังไม่ได้ทดสอบ end-to-end travel flow ผ่าน LINE production; Google Calendar, Notion และ Groq ยังใช้ automated mocks เพื่อไม่เปลี่ยนข้อมูลภายนอกโดยไม่จำเป็น

## 9. Deployment/operation ที่ต้องรู้

- host ยืนยันแล้วว่าเป็น Render Free และ repo ไม่มี `render.yaml`; การตั้งค่าอยู่ใน dashboard
- LINE webhook ชี้มาที่ `https://my-secretary-vila.onrender.com/webhook`, `Use webhook` เปิด และ official test ได้ HTTP 200 ณ วันที่ 28 กรกฎาคม 2026
- `Webhook redelivery` เปิดและ Verify ได้ `Success` ณ วันที่ 30 กรกฎาคม 2026; หากปิดในอนาคตต้องบันทึกสาเหตุและทดสอบใหม่
- `GET /ping` เป็น health/keep-alive endpoint สาธารณะและไม่เปลี่ยนข้อมูล
- `GET /trigger-summary` เปลี่ยนข้อมูลภายนอก (ส่ง LINE push) และ production ต้องส่ง header `x-cron-secret`
- ไม่ต้องตั้ง user map สำหรับ flow ปกติ ผู้ใช้เพียงเพิ่มบอทและถาม “งานค้างของฉัน” ระบบจะใช้ LINE account เดียวกันข้ามอุปกรณ์; งานเก่าควรมี `Author` ตรงกับชื่อเล่นในการจับคู่ครั้งแรก
- หากมีคนชื่อเล่น LINE ซ้ำกัน ควรใช้ `LINE_NOTION_USER_MAP` ชั่วคราวเพื่อระบุค่า `Author` ของงานเก่าให้ต่างกันก่อน migration; หลังมี `LINE User ID` แล้วชื่อเล่นซ้ำหรือเปลี่ยนชื่อไม่มีผล
- daily summary และ Calendar reminder อัตโนมัติ push แยกรายผู้รับจาก durable subscriber registry; summary กรอง Notion ด้วย LINE ID ของผู้รับและใช้ Calendar กลาง
- Notion reminder ส่งไป `LINE User ID` ของเจ้าของงานแต่ละรายการ งาน legacy ที่ยังไม่มี ID จะยังไม่เตือนจนกว่าเจ้าของงานจะถามงานค้างเพื่อให้ระบบ migrate identity
- มี internal node-cron เวลา 08:00, startup catch-up ถึงก่อน 12:00 และ GitHub Action fallback เวลา 08:05; Upstash state กับ LINE retry key ป้องกัน summary/reminder ซ้ำหลัง restart
- recurring keep-alive ใช้ Cloudflare Worker `secretary-bot-keepalive` บนแผน Free ทุก 10 นาที; private-repo GitHub keep-alive เป็น manual-only เพื่อไม่เสี่ยงเกิน Actions quota
- Cloudflare Worker Free มีโควตา 100,000 requests/วันและบัญชีนี้ยืนยันว่าอยู่แผน $0 ณ วันที่ 28 กรกฎาคม 2026; keep-alive ใช้ประมาณ 144 scheduled invocations/วัน แต่ต้องตรวจเงื่อนไข/โควตาอีกครั้งหาก Cloudflare เปลี่ยนแผน
- Render Health Check Path คือ `/ping`; health check ช่วย restart instance ที่ค้าง แต่ recurring Cloudflare request เป็นตัวป้องกัน Free instance sleep
- Render Application log วันที่ 5 กรกฎาคม 2026 แสดง summary เริ่มตรง 08:00:00; โค้ด internal node-cron เป็นแหล่งเรียกที่ยืนยันได้ ส่วน Render Free ไม่เปิด Request logs จึงยังระบุชื่อเว็บภายนอกจากย้อนหลังไม่ได้ หลัง deploy log ใหม่จะแยก internal trigger และ HTTP user-agent ได้
- LINE endpoint สำหรับดึง friend IDs ทั้งหมดจำกัดเฉพาะ verified/premium account; ถ้า production account ไม่มีสิทธิ์ เพื่อนเดิมที่ยังไม่อยู่ใน registry ต้องส่งข้อความหรือกดปุ่มกับบอทหนึ่งครั้งหลัง deploy
- Render Free ยังอาจ restart ได้ทุกเมื่อและไม่มี SLA แต่ memory/confirmation จะไม่หายเพราะอยู่ใน Upstash
- Upstash standard token เขียนข้อมูลได้ ห้ามแสดงในแชท log หรือ commit; read-only token ใช้กับบอทไม่ได้

## 10. ข้อควรระวังสำหรับแชทถัดไป

- เริ่มด้วย `git status --short --branch`; มี `.DS_Store` ที่ modified มาก่อนงานรอบนี้และไม่ควรเขียนทับแบบไม่ตรวจ
- อย่าอ่านหรือแสดงค่าใน `.env`
- อย่า commit/push/deploy จนกว่าเจ้าของจะสั่งในแชทนั้น
- อย่าเพิ่ม GitNexus/MemPalace กลับมา
- ถ้าจะแก้ `server.js` ให้รักษา Notion ownership check ทุก mutation, confirmation ของการเปลี่ยนข้อมูล, timezone Bangkok และ memory safety
- โมเดล Groq เปลี่ยนสถานะได้ ต้องตรวจเอกสารทางการก่อนเปลี่ยน default

## 11. Prompt สำหรับเปิดแชทใหม่

คัดลอกข้อความนี้ไปใช้ได้ทันที:

```text
ช่วยพัฒนาโปรเจกต์ secretary-bot ต่อ โดยเริ่มจากอ่าน AGENTS.md และ PROJECT_HANDOFF.md ให้ครบ ตรวจ git status และห้ามเปิดเผยค่าใน .env

เป้าหมายระยะนี้: ทำ P0 ใน PROJECT_HANDOFF.md ให้ production เชื่อถือได้ก่อน แล้วค่อยเริ่ม P1 เรื่องวางแผนการเดินทาง

รักษาพฤติกรรมเดิมของ LINE, Google Calendar, Notion และหน่วยความจำที่สอนได้ ห้ามใช้ GitNexus/MemPalace ห้าม commit/push/deploy จนกว่าจะสั่ง และหลังแก้ต้องรัน npm run check, npm test, npm audit --omit=dev
```

งานถัดไป: ต่อ P3 workflow ของบประมาณ (opportunity → eligibility → เอกสาร → budget → approval → reporting) บน Project Brief เดิม โดยออกแบบสถานะและ confirmation ให้ชัดเจน; หากเพิ่มการค้นทุนหรือกฎล่าสุด ต้องใช้ web research พร้อม URL อ้างอิงและวันที่ตรวจ ห้ามใช้ production credentials ใน automated tests

## 12. เอกสารอ้างอิงที่ต้องตรวจเมื่ออัปเดตโมเดล

- [Groq model deprecations](https://console.groq.com/docs/deprecations)
- [Groq images and vision](https://console.groq.com/docs/vision)
- [Groq tool use](https://console.groq.com/docs/tool-use/overview)
- [Google Maps Routes API](https://developers.google.com/maps/documentation/routes)
- [Compute Routes](https://developers.google.com/maps/documentation/routes/compute_route_directions)
- [LINE: Get user IDs](https://developers.line.biz/en/docs/messaging-api/getting-user-ids/)
- [LINE: Receive messages and webhook redelivery](https://developers.line.biz/en/docs/messaging-api/receiving-messages/)
- [LINE Messaging API: Webhook settings](https://developers.line.biz/en/reference/messaging-api/#webhook-settings)
