const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');

const { createSecretaryBot } = require('../server');
const { UpstashMemoryStore, createMemoryService } = require('../lib/memory');
const { UpstashRuntimeStateStore } = require('../lib/runtime-state');
const { FakeRedis } = require('../test-support/fake-redis');

const OWNER = 'owner-user';
const BASE_CONFIG = {
  channelAccessToken: 'line-token',
  channelSecret: 'line-secret',
  userId: OWNER
};

function createLineMock(profiles = {}) {
  const replies = [];
  const pushes = [];
  return {
    replies,
    pushes,
    client: {
      getProfile: async userId => ({ displayName: profiles[userId] || 'เจ้านาย' }),
      replyMessage: async request => {
        replies.push(request);
        return {};
      },
      pushMessage: async (request, retryKey) => {
        pushes.push({ request, retryKey });
        return {};
      }
    }
  };
}

function textEvent(text, replyToken = 'reply-token', userId = OWNER) {
  return {
    type: 'message',
    replyToken,
    source: { userId },
    message: { type: 'text', text }
  };
}

function postbackEvent(data, params = undefined, replyToken = 'postback-token', userId = OWNER) {
  return {
    type: 'postback',
    replyToken,
    source: { userId },
    postback: { data, params }
  };
}

function findActionData(value, prefix) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.data === 'string' && value.data.startsWith(prefix)) return value.data;
  for (const child of Object.values(value)) {
    const found = findActionData(child, prefix);
    if (found) return found;
  }
  return null;
}

function createSchedulerMock() {
  const jobs = [];
  return {
    jobs,
    schedule(expression, callback, options) {
      const job = {
        expression,
        callback,
        options,
        stopped: false,
        stop() {
          this.stopped = true;
        }
      };
      jobs.push(job);
      return job;
    }
  };
}

function createBot({
  line,
  stateFilePath,
  config = BASE_CONFIG,
  env,
  services = {},
  httpClient,
  now = () => new Date('2026-06-30T05:00:00.000Z'),
  scheduler
} = {}) {
  return createSecretaryBot({
    config,
    env,
    stateFilePath,
    lineClient: line.client,
    lineContentClient: {},
    webhookMiddleware: (req, res, next) => next(),
    httpClient,
    now,
    scheduler,
    services: {
      ensureMemoryStorageReady: () => {},
      getMemoryContext: () => 'ยังไม่มีข้อมูลระยะยาวที่บันทึกไว้',
      listMemories: async () => [],
      ...services
    }
  });
}

test('adds a calendar event through LINE while preserving parsed times', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  let created;
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    services: {
      listEvents: async () => [],
      createEvent: async (...args) => {
        created = args;
        return { htmlLink: 'https://calendar.test/event' };
      }
    }
  });

  await bot.handleEvent(textEvent('ช่วยเพิ่มนัด วันที่ 15 ประชุมทีมชุมชน เวลา 10.00-11.30 หน่อย'));

  assert.deepEqual(created, [
    'ประชุมทีมชุมชน',
    '2026-07-15T10:00:00+07:00',
    '2026-07-15T11:30:00+07:00',
    { location: undefined, description: undefined }
  ]);
  assert.equal(line.replies.length, 1);
  assert.equal(line.replies[0].messages[0].type, 'flex');
});

test('all LINE users share the same Calendar', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  let createCalls = 0;
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    services: {
      listEvents: async () => [],
      createEvent: async () => {
        createCalls++;
        return { htmlLink: 'https://calendar.test/shared-event' };
      }
    }
  });
  const event = textEvent('เพิ่มนัด วันที่ 15 ประชุม เวลา 10.00-11.00');
  event.source.userId = 'not-the-owner';

  await bot.handleEvent(event);

  assert.equal(createCalls, 1);
  assert.equal(line.replies[0].messages[0].type, 'flex');
});

test('concurrent webhook redelivery stays deduplicated after a bot restart', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const stateFilePath = path.join(directory, 'state.json');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let createCalls = 0;
  let releaseCreate;
  let createStartedResolve;
  const createStarted = new Promise(resolve => {
    createStartedResolve = resolve;
  });
  const services = {
    listEvents: async () => [],
    createEvent: async () => {
      createCalls++;
      createStartedResolve();
      await new Promise(resolve => {
        releaseCreate = resolve;
      });
      return { htmlLink: 'https://calendar.test/deduplicated-event' };
    }
  };
  const originalEvent = {
    ...textEvent('เพิ่มนัด วันที่ 15 ประชุม เวลา 10.00-11.00'),
    webhookEventId: 'webhook-event-calendar-1',
    deliveryContext: { isRedelivery: false }
  };

  const firstLine = createLineMock();
  const firstBot = createBot({ line: firstLine, stateFilePath, services });
  const firstHandling = firstBot.handleEvent(originalEvent);
  await createStarted;
  const concurrentRedelivery = firstBot.handleEvent({
    ...originalEvent,
    replyToken: 'concurrent-redelivery-token',
    deliveryContext: { isRedelivery: true }
  });
  releaseCreate();
  await Promise.all([firstHandling, concurrentRedelivery]);

  const secondLine = createLineMock();
  const secondBot = createBot({ line: secondLine, stateFilePath, services });
  await secondBot.handleEvent({
    ...originalEvent,
    replyToken: 'redelivered-reply-token',
    deliveryContext: { isRedelivery: true }
  });

  assert.equal(createCalls, 1);
  assert.equal(firstLine.replies.length, 1);
  assert.equal(secondLine.replies.length, 0);
});

test('LINE users automatically see only pending Notion tasks matching their identity', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock({ 'line-a': 'เอ', 'line-b': 'บี' });
  const requestedIdentities = [];
  let calendarCalls = 0;
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    config: {
      ...BASE_CONFIG,
      notionApiKey: 'notion-key',
      notionDatabaseId: 'notion-database',
      googleTokens: { access_token: 'calendar-token' }
    },
    services: {
      listPendingNotionTasks: async options => {
        requestedIdentities.push({ lineUserId: options.lineUserId, author: options.author });
        return [{
          id: `task-${options.author}`,
          title: `งานของ${options.author}`,
          priority: 'Medium',
          url: 'https://notion.test/task'
        }];
      },
      listEvents: async () => {
        calendarCalls++;
        return [];
      }
    }
  });

  await bot.handleEvent(textEvent('งานค้างของฉันมีอะไรบ้าง', 'reply-a', 'line-a'));
  await bot.handleEvent(textEvent('ขอดูงานที่ยังไม่เสร็จ', 'reply-b', 'line-b'));

  assert.deepEqual(requestedIdentities, [
    { lineUserId: 'line-a', author: 'เอ' },
    { lineUserId: 'line-b', author: 'บี' }
  ]);
  assert.equal(calendarCalls, 0);
  assert.match(JSON.stringify(line.replies[0]), /งานของเอ/);
  assert.doesNotMatch(JSON.stringify(line.replies[0]), /งานของบี/);
  assert.match(JSON.stringify(line.replies[1]), /งานของบี/);
});

test('LINE users cannot complete another identity task by forging a postback', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  const updated = [];
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    config: BASE_CONFIG,
    services: {
      listPendingNotionTasks: async options => {
        assert.equal(options.lineUserId, 'line-a');
        assert.equal(options.migrateLegacy, true);
        return [{ id: 'task-a' }];
      },
      updateNotionTask: async (...args) => updated.push(args)
    }
  });

  await bot.handleEvent(postbackEvent('action=done_task&id=task-b', undefined, 'forged', 'line-a'));
  await bot.handleEvent(postbackEvent('action=done_task&id=task-a', undefined, 'own', 'line-a'));

  assert.deepEqual(updated, [['task-a', { status: 'Done' }]]);
  assert.match(line.replies[0].messages[0].text, /เฉพาะงาน Notion ของตัวเอง/);
  assert.match(line.replies[1].messages[0].text, /Done/);
});

test('the configured owner also cannot complete another LINE identity task', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  let updateCalls = 0;
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    services: {
      listPendingNotionTasks: async options => {
        assert.equal(options.lineUserId, OWNER);
        return [{ id: 'owner-task' }];
      },
      updateNotionTask: async () => { updateCalls++; }
    }
  });

  await bot.handleEvent(postbackEvent('action=done_task&id=another-user-task'));

  assert.equal(updateCalls, 0);
  assert.match(line.replies[0].messages[0].text, /เฉพาะงาน Notion ของตัวเอง/);
});

test('Notion edit and delete tools enforce the caller identity', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  const updates = [];
  const deletes = [];
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    services: {
      listPendingNotionTasks: async options => options.lineUserId === 'line-a' ? [{ id: 'task-a' }] : [],
      updateNotionTask: async (...args) => updates.push(args),
      deleteNotionTask: async (...args) => deletes.push(args)
    }
  });
  const context = { lineUserId: 'line-a', notionAuthor: 'เอ' };

  assert.equal((await bot.tools.update_notion_task({ pageId: 'task-b', status: 'Done' }, context)).success, false);
  assert.equal((await bot.tools.delete_notion_task({ pageId: 'task-b' }, context)).success, false);
  assert.equal((await bot.tools.update_notion_task({ pageId: 'task-a', priority: 'High' }, context)).success, true);
  assert.equal((await bot.tools.delete_notion_task({ pageId: 'task-a' }, context)).success, true);

  assert.deepEqual(updates, [['task-a', {
    title: undefined,
    description: undefined,
    status: undefined,
    priority: 'High',
    date: undefined,
    remind: undefined
  }]]);
  assert.deepEqual(deletes, [['task-a']]);
});

test('conflict confirmation survives a bot restart before creating the event', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const stateFilePath = path.join(directory, 'state.json');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const firstLine = createLineMock();
  const firstBot = createBot({
    line: firstLine,
    stateFilePath,
    services: {
      listEvents: async () => [{
        summary: 'นัดเดิม',
        start: { dateTime: '2026-07-15T10:15:00+07:00' },
        end: { dateTime: '2026-07-15T10:45:00+07:00' }
      }]
    }
  });

  await firstBot.handleEvent(textEvent('เพิ่มนัด วันที่ 15 ประชุมทีมชุมชน เวลา 10.00-11.30'));
  const confirmationData = findActionData(firstLine.replies[0], 'action=confirm_create_event');
  assert.ok(confirmationData);

  const secondLine = createLineMock();
  let created;
  const secondBot = createBot({
    line: secondLine,
    stateFilePath,
    services: {
      createEvent: async (...args) => {
        created = args;
        return { htmlLink: 'https://calendar.test/confirmed' };
      }
    }
  });
  await secondBot.handleEvent(postbackEvent(confirmationData));

  assert.equal(created[0], 'ประชุมทีมชุมชน');
  assert.equal(created[1], '2026-07-15T10:00:00+07:00');
  assert.equal(secondLine.replies[0].messages[0].type, 'flex');
});

test('reschedules with the original duration and patches no summary', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  let updateArgs;
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    services: {
      getEvent: async () => ({
        id: 'event-1',
        summary: 'ประชุมชื่อยาวที่ต้องอยู่ครบ',
        start: { dateTime: '2026-07-14T10:00:00+07:00' },
        end: { dateTime: '2026-07-14T11:00:00+07:00' }
      }),
      listEvents: async () => [],
      updateEvent: async (...args) => {
        updateArgs = args;
        return { summary: 'ประชุมชื่อยาวที่ต้องอยู่ครบ', htmlLink: 'https://calendar.test/rescheduled' };
      }
    }
  });

  await bot.handleEvent(postbackEvent('action=select_reschedule_date&id=event-1&date=2026-07-16'));
  const executeData = findActionData(line.replies[0], 'action=execute_reschedule');
  assert.ok(executeData);
  await bot.handleEvent(postbackEvent(executeData, undefined, 'execute-token'));

  assert.deepEqual(updateArgs, [
    'event-1',
    null,
    '2026-07-16T08:00:00+07:00',
    '2026-07-16T09:00:00+07:00'
  ]);
  assert.doesNotMatch(executeData, /summary=/);
});

test('routes a Groq tool call into mocked Notion and replies on LINE', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  const requests = [];
  let notionArgs;
  const httpClient = {
    post: async (url, payload) => {
      requests.push({ url, payload });
      if (requests.length === 1) {
        return {
          data: {
            choices: [{
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{
                  id: 'tool-1',
                  type: 'function',
                  function: {
                    name: 'add_notion_task',
                    arguments: JSON.stringify({ title: 'เตรียมเอกสารชุมชน', priority: 'High' })
                  }
                }]
              }
            }]
          }
        };
      }
      return { data: { choices: [{ message: { role: 'assistant', content: 'จดให้แล้วค่ะ' } }] } };
    }
  };
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    config: { ...BASE_CONFIG, groqApiKey: 'groq-test-key' },
    httpClient,
    services: {
      listPendingNotionTasks: async () => [],
      addNotionTask: async (...args) => {
        notionArgs = args;
        return { url: 'https://notion.test/task' };
      }
    }
  });

  await bot.handleEvent(textEvent('ช่วยจดงานเตรียมเอกสารชุมชน'));

  assert.equal(requests.length, 2);
  assert.ok(Array.isArray(requests[0].payload.tools));
  assert.equal(notionArgs[0], 'เตรียมเอกสารชุมชน');
  assert.equal(notionArgs[2], 'High');
  assert.equal(notionArgs[4], 'เจ้านาย');
  assert.deepEqual(notionArgs[6], { lineUserId: OWNER });
  assert.equal(line.replies[0].messages[0].type, 'flex');
});

test('routes a community Project Brief through structured memory and reports missing fields', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  const requests = [];
  let savedBrief;
  const httpClient = {
    post: async (_url, payload) => {
      requests.push(payload);
      if (requests.length === 1) {
        const toolNames = payload.tools.map(tool => tool.function.name);
        assert.ok(toolNames.includes('upsert_community_project_brief'));
        assert.ok(toolNames.includes('list_community_project_briefs'));
        assert.match(payload.messages[0].content, /บันทึกเฉพาะข้อมูลที่เจ้านายบอกชัดเจน/);
        return {
          data: {
            choices: [{
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{
                  id: 'tool-community-1',
                  type: 'function',
                  function: {
                    name: 'upsert_community_project_brief',
                    arguments: JSON.stringify({
                      name: 'ครัวพื้นบ้านเพื่อเด็ก',
                      area: 'ตำบลตัวอย่าง จังหวัดสงขลา',
                      targetGroup: 'เด็กอายุ 7-12 ปี',
                      localAssets: 'ปลาและผักพื้นบ้าน'
                    })
                  }
                }]
              }
            }]
          }
        };
      }
      return {
        data: {
          choices: [{
            message: {
              role: 'assistant',
              content: 'สร้าง Project Brief ให้แล้วค่ะ ตอนนี้ยังข้อมูลงบประมาณและกำหนดส่งนะคะ'
            }
          }]
        }
      };
    }
  };
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    config: { ...BASE_CONFIG, groqApiKey: 'groq-test-key' },
    httpClient,
    services: {
      upsertCommunityProject: async args => {
        savedBrief = args;
        return {
          created: true,
          project: { id: 'brief-1', ...args },
          missingFields: ['problem', 'budget', 'stakeholders', 'indicators', 'deadline']
        };
      }
    }
  });

  await bot.handleEvent(textEvent('สร้าง Project Brief ครัวพื้นบ้านเพื่อเด็ก ที่ตำบลตัวอย่าง กลุ่มเป้าหมายเด็ก 7-12 ปี ใช้ปลาและผักพื้นบ้าน'));

  assert.equal(savedBrief.name, 'ครัวพื้นบ้านเพื่อเด็ก');
  assert.equal(savedBrief.area, 'ตำบลตัวอย่าง จังหวัดสงขลา');
  assert.equal(line.replies[0].messages[0].type, 'text');
  assert.match(line.replies[0].messages[0].text, /งบประมาณ/);
});

test('routes travel planning through the provider and replies with a sourced Flex plan', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  const requests = [];
  let travelArgs;
  const httpClient = {
    post: async (_url, payload) => {
      requests.push(payload);
      if (requests.length === 1) {
        const toolNames = payload.tools.map(tool => tool.function.name);
        assert.ok(toolNames.includes('plan_travel'));
        assert.match(payload.messages[0].content, /สำนักงานปกติอยู่ที่สงขลา/);
        return {
          data: {
            choices: [{
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{
                  id: 'tool-travel-1',
                  type: 'function',
                  function: {
                    name: 'plan_travel',
                    arguments: JSON.stringify({
                      origin: 'สำนักงาน สงขลา',
                      destination: 'ศาลากลางจังหวัดสงขลา',
                      arrivalTime: '2026-07-01T12:00:00+07:00'
                    })
                  }
                }]
              }
            }]
          }
        };
      }
      return { data: { choices: [{ message: { role: 'assistant', content: 'เตรียมแผนให้แล้วค่ะ' } }] } };
    }
  };
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    config: { ...BASE_CONFIG, groqApiKey: 'groq-test-key' },
    httpClient,
    services: {
      listMemories: async () => [{
        id: 'memory-location-1',
        category: 'location',
        fact: 'สำนักงานปกติอยู่ที่สงขลา'
      }],
      computeTravelPlan: async args => {
        travelArgs = args;
        return {
          ...args,
          travelMode: 'DRIVE',
          arrivalTime: '2026-07-01T05:00:00.000Z',
          leaveAt: '2026-07-01T03:59:00.000Z',
          durationMinutes: 46,
          bufferMinutes: 15,
          distanceMeters: 12345,
          checkedAt: '2026-06-30T05:00:00.000Z',
          routeTimeBasis: '2026-07-01T03:45:00.000Z',
          trafficAware: true,
          source: 'Google Maps Routes API'
        };
      }
    }
  });

  await bot.handleEvent(textEvent('ช่วยวางแผนเดินทางจากสำนักงานไปศาลากลางให้ถึงเที่ยงพรุ่งนี้'));

  assert.equal(travelArgs.origin, 'สำนักงาน สงขลา');
  assert.equal(travelArgs.destination, 'ศาลากลางจังหวัดสงขลา');
  assert.equal(line.replies.length, 1);
  assert.equal(line.replies[0].messages.length, 1);
  assert.equal(line.replies[0].messages[0].type, 'flex');
  assert.match(JSON.stringify(line.replies[0]), /Google Maps Routes API/);
});

test('travel planning asks for a missing origin without calling the provider', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  let providerCalls = 0;
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    services: {
      computeTravelPlan: async () => { providerCalls++; }
    }
  });

  const result = await bot.tools.plan_travel({
    destination: 'ศาลากลางจังหวัดสงขลา',
    arrivalTime: '2026-07-01T12:00:00+07:00'
  });

  assert.equal(result.success, false);
  assert.equal(result.missingOrigin, true);
  assert.equal(providerCalls, 0);
  assert.match(result.error, /ต้นทาง/);
});

test('daily summary remains deduplicated after a bot restart', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const stateFilePath = path.join(directory, 'state.json');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const summaryIdentities = [];
  const config = {
    ...BASE_CONFIG,
    notionApiKey: 'notion-key',
    notionDatabaseId: 'notion-database'
  };
  const services = {
    listPendingNotionTasks: async options => {
      summaryIdentities.push(options);
      return [];
    },
    listEvents: async () => []
  };

  const firstLine = createLineMock();
  const firstBot = createBot({ line: firstLine, stateFilePath, config, services });
  assert.equal(await firstBot.sendPushSummary(), true);
  assert.equal(firstLine.pushes.length, 1);
  assert.match(firstLine.pushes[0].retryKey, /^[0-9a-f-]{36}$/);
  assert.equal(summaryIdentities[0].lineUserId, OWNER);

  const secondLine = createLineMock();
  const secondBot = createBot({ line: secondLine, stateFilePath, config, services });
  assert.equal(await secondBot.sendPushSummary(), false);
  assert.equal(secondLine.pushes.length, 0);
});

test('startup catches up a missed morning summary once across restarts', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const stateFilePath = path.join(directory, 'state.json');
  const bots = [];
  t.after(async () => {
    for (const bot of bots) await bot.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const morningNow = () => new Date('2026-06-30T02:15:00.000Z');

  const firstLine = createLineMock();
  const firstBot = createBot({
    line: firstLine,
    stateFilePath,
    now: morningNow,
    scheduler: createSchedulerMock()
  });
  bots.push(firstBot);
  await firstBot.start(0);
  assert.equal(firstLine.pushes.length, 1);
  await firstBot.stop();

  const secondLine = createLineMock();
  const secondBot = createBot({
    line: secondLine,
    stateFilePath,
    now: morningNow,
    scheduler: createSchedulerMock()
  });
  bots.push(secondBot);
  await secondBot.start(0);

  assert.equal(secondLine.pushes.length, 0);
});

test('startup does not send a stale daily summary at or after noon in Bangkok', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const line = createLineMock();
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    now: () => new Date('2026-06-30T05:00:00.000Z'),
    scheduler: createSchedulerMock()
  });
  t.after(async () => {
    await bot.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  await bot.start(0);

  assert.equal(line.pushes.length, 0);
});

test('cron jobs use no-overlap scheduling and skip an in-flight summary run', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const scheduler = createSchedulerMock();
  const line = createLineMock();
  let releaseProfile;
  let profileStartedResolve;
  const profileStarted = new Promise(resolve => {
    profileStartedResolve = resolve;
  });
  line.client.getProfile = async () => {
    profileStartedResolve();
    return new Promise(resolve => {
      releaseProfile = resolve;
    });
  };
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    scheduler
  });
  t.after(async () => {
    await bot.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await bot.start(0);
  const summaryJob = scheduler.jobs.find(job => job.expression === '0 8 * * *');

  const firstRun = summaryJob.callback();
  await profileStarted;
  const overlappingRun = await summaryJob.callback();
  releaseProfile({ displayName: 'เจ้านาย' });

  assert.equal(overlappingRun, false);
  assert.equal(await firstRun, true);
  assert.equal(line.pushes.length, 1);
  assert.equal(scheduler.jobs.length, 2);
  for (const job of scheduler.jobs) {
    assert.deepEqual(job.options, {
      timezone: 'Asia/Bangkok',
      noOverlap: true
    });
  }
});

test('a failed cron summary is logged, releases its lock, and can retry', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const scheduler = createSchedulerMock();
  const line = createLineMock();
  const errors = [];
  t.mock.method(console, 'error', (...args) => {
    errors.push(args);
  });
  let pushAttempts = 0;
  line.client.pushMessage = async (request, retryKey) => {
    pushAttempts++;
    if (pushAttempts === 1) throw new Error('simulated LINE failure');
    line.pushes.push({ request, retryKey });
    return {};
  };
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    scheduler
  });
  t.after(async () => {
    await bot.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await bot.start(0);
  const summaryJob = scheduler.jobs.find(job => job.expression === '0 8 * * *');

  assert.equal(await summaryJob.callback(), false);
  assert.equal(await summaryJob.callback(), true);
  assert.equal(pushAttempts, 2);
  assert.equal(line.pushes.length, 1);
  assert.ok(errors.some(args => String(args[0]).includes('[CRON DAILY SUMMARY ERROR]')));
});

test('daily summary syncs LINE friends and keeps each Notion summary private', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const stateFilePath = path.join(directory, 'state.json');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock({
    [OWNER]: 'หมู',
    'line-a': 'มายด์',
    'line-b': 'เล็ก'
  });
  const followerCalls = [];
  line.client.getFollowers = async start => {
    followerCalls.push(start || null);
    if (!start) return { userIds: ['line-a'], next: 'page-2' };
    return { userIds: ['line-b'] };
  };
  const summaryIdentities = [];
  const bot = createBot({
    line,
    stateFilePath,
    config: {
      ...BASE_CONFIG,
      notionApiKey: 'notion-key',
      notionDatabaseId: 'notion-database'
    },
    services: {
      listPendingNotionTasks: async options => {
        summaryIdentities.push(options);
        return [{
          id: `task-${options.lineUserId}`,
          title: `งานของ ${options.lineUserId}`,
          priority: 'Medium'
        }];
      },
      listEvents: async () => []
    }
  });

  assert.equal(await bot.sendPushSummary(), true);
  assert.deepEqual(followerCalls, [null, 'page-2']);
  assert.deepEqual(line.pushes.map(push => push.request.to).sort(), [OWNER, 'line-a', 'line-b'].sort());
  assert.deepEqual(summaryIdentities.map(options => options.lineUserId).sort(), [OWNER, 'line-a', 'line-b'].sort());
  for (const push of line.pushes) {
    const payload = JSON.stringify(push.request.messages);
    assert.match(payload, new RegExp(`งานของ ${push.request.to}`));
    for (const otherUserId of [OWNER, 'line-a', 'line-b'].filter(id => id !== push.request.to)) {
      assert.doesNotMatch(payload, new RegExp(`งานของ ${otherUserId}`));
    }
  }
});

test('Calendar reminders reach users captured by LINE webhooks', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const stateFilePath = path.join(directory, 'state.json');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  const bot = createBot({
    line,
    stateFilePath,
    config: { ...BASE_CONFIG, googleTokens: { access_token: 'calendar-token' } },
    services: {
      listUpcomingEvents: async () => [{
        id: 'event-shared',
        summary: 'ประชุมร่วมกัน',
        start: { dateTime: '2026-06-30T12:10:00+07:00' }
      }]
    }
  });

  await bot.handleEvent({ type: 'follow', source: { userId: 'line-a' } });
  await bot.checkCalendarReminders();

  assert.deepEqual(line.pushes.map(push => push.request.to).sort(), [OWNER, 'line-a'].sort());
});

test('Notion and Calendar reminders remain deduplicated after restart', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const stateFilePath = path.join(directory, 'state.json');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const config = {
    ...BASE_CONFIG,
    notionApiKey: 'notion-key',
    notionDatabaseId: 'notion-database',
    googleTokens: { access_token: 'calendar-token' }
  };
  const services = {
    listPendingNotionTasks: async () => [{
      id: 'task-1',
      title: 'ส่งเอกสาร',
      lineUserId: 'line-a',
      date: '2026-06-30T12:04:00+07:00',
      remind: true,
      url: 'https://notion.test/task-1'
    }],
    listUpcomingEvents: async () => [{
      id: 'event-1',
      summary: 'ประชุมชุมชน',
      start: { dateTime: '2026-06-30T12:10:00+07:00' },
      location: 'ศาลาชุมชน',
      htmlLink: 'https://calendar.test/event-1'
    }]
  };

  const firstLine = createLineMock();
  const firstBot = createBot({ line: firstLine, stateFilePath, config, services });
  await firstBot.checkNotionReminders();
  await firstBot.checkCalendarReminders();
  assert.equal(firstLine.pushes.length, 2);
  assert.deepEqual(firstLine.pushes.map(push => push.request.to).sort(), [OWNER, 'line-a'].sort());

  const secondLine = createLineMock();
  const secondBot = createBot({ line: secondLine, stateFilePath, config, services });
  await secondBot.checkNotionReminders();
  await secondBot.checkCalendarReminders();
  assert.equal(secondLine.pushes.length, 0);
});

test('startup validates Notion before serving traffic', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const line = createLineMock();
  let identitySetupCalls = 0;
  let validationCalls = 0;
  const bot = createSecretaryBot({
    config: {
      ...BASE_CONFIG,
      notionApiKey: 'notion-key',
      notionDatabaseId: 'notion-database'
    },
    env: { NODE_ENV: 'test' },
    stateFilePath: path.join(directory, 'state.json'),
    lineClient: line.client,
    lineContentClient: {},
    webhookMiddleware: (req, res, next) => next(),
    now: () => new Date('2026-06-30T05:00:00.000Z'),
    services: {
      ensureMemoryStorageReady: () => {},
      ensureNotionUserIdentityProperty: async () => {
        identitySetupCalls++;
        return { created: true };
      },
      validateNotionSchema: async () => {
        validationCalls++;
        return { valid: true };
      }
    }
  });
  t.after(async () => {
    await bot.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const server = await bot.start(0);
  const response = await fetch(`http://127.0.0.1:${server.address().port}/ping`);

  assert.equal(identitySetupCalls, 1);
  assert.equal(validationCalls, 1);
  assert.equal(await response.text(), 'pong');
});

test('summary endpoint requires the production cron secret', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  const line = createLineMock();
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    env: { NODE_ENV: 'production', CRON_SECRET: 'cron-test-secret' },
    services: {
      listPendingNotionTasks: async () => [],
      listEvents: async () => []
    }
  });
  const server = bot.app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const denied = await fetch(`${baseUrl}/trigger-summary`, {
    headers: { 'x-cron-secret': 'wrong-secret' }
  });
  assert.equal(denied.status, 401);
  assert.equal(line.pushes.length, 0);

  const accepted = await fetch(`${baseUrl}/trigger-summary`, {
    headers: { 'x-cron-secret': 'cron-test-secret' }
  });
  assert.equal(accepted.status, 200);
  assert.equal(line.pushes.length, 1);
});

test('production startup and taught memory work with Upstash persistence', async (t) => {
  const redis = new FakeRedis();
  const line = createLineMock();
  const memory = createMemoryService({ store: new UpstashMemoryStore(redis) });
  const bot = createSecretaryBot({
    config: BASE_CONFIG,
    env: {
      NODE_ENV: 'production',
      CRON_SECRET: 'cron-test-secret',
      UPSTASH_REDIS_REST_URL: 'https://redis.test',
      UPSTASH_REDIS_REST_TOKEN: 'redis-test-token'
    },
    memoryService: memory,
    stateStore: new UpstashRuntimeStateStore(redis),
    lineClient: line.client,
    lineContentClient: {},
    webhookMiddleware: (req, res, next) => next(),
    now: () => new Date('2026-06-30T05:00:00.000Z')
  });
  t.after(() => bot.stop());

  await bot.start(0);
  const result = await bot.tools.remember_user_fact({
    fact: 'เจ้านายชอบสรุปงานแบบสั้น',
    category: 'preference'
  });

  assert.equal(result.success, true);
  const afterRestart = createMemoryService({ store: new UpstashMemoryStore(redis) });
  assert.match(await afterRestart.getMemoryContext('สรุปงาน'), /ชอบสรุปงานแบบสั้น/);
});

test('continues a normal LINE reply when persistent memory is temporarily unavailable', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'secretary-integration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const line = createLineMock();
  const bot = createBot({
    line,
    stateFilePath: path.join(directory, 'state.json'),
    config: { ...BASE_CONFIG, groqApiKey: 'groq-test-key' },
    services: {
      getMemoryContext: async () => { throw new Error('storage unavailable'); }
    },
    httpClient: {
      post: async () => ({
        data: { choices: [{ message: { role: 'assistant', content: 'พร้อมช่วยค่ะ' } }] }
      })
    }
  });

  await bot.handleEvent(textEvent('สวัสดี'));

  assert.equal(line.replies[0].messages[0].text, 'พร้อมช่วยค่ะ');
});
