const assert = require('node:assert/strict');
const test = require('node:test');

const {
  REQUIRED_NOTION_PROPERTIES,
  addNotionTask,
  ensureNotionUserIdentityProperty,
  listPendingNotionTasks,
  searchNotionTask,
  validateNotionSchema
} = require('../lib/notion');

function validProperties() {
  const properties = {};
  for (const [name, type] of Object.entries(REQUIRED_NOTION_PROPERTIES)) {
    properties[name] = { type, [type]: {} };
  }
  properties.Status.select.options = ['To Do', 'In Progress', 'Done'].map(name => ({ name }));
  properties.Priority.select.options = ['Low', 'Medium', 'High'].map(name => ({ name }));
  return properties;
}

test('accepts the Notion schema required by task flows', async () => {
  const client = {
    databases: {
      retrieve: async () => ({ properties: validProperties() })
    }
  };

  const result = await validateNotionSchema({
    client,
    config: { notionApiKey: 'test-key', notionDatabaseId: 'test-database' }
  });

  assert.equal(result.valid, true);
  assert.equal(result.propertyCount, 9);
});

test('adds the LINE User ID rich-text property when the Notion database lacks it', async () => {
  let updateArgs;
  const client = {
    databases: {
      retrieve: async () => ({ properties: {} }),
      update: async args => { updateArgs = args; }
    }
  };

  const result = await ensureNotionUserIdentityProperty({
    client,
    config: { notionApiKey: 'test-key', notionDatabaseId: 'test-database' }
  });

  assert.equal(result.created, true);
  assert.deepEqual(updateArgs, {
    database_id: 'test-database',
    properties: { 'LINE User ID': { rich_text: {} } }
  });
});

test('keeps an existing LINE User ID rich-text property unchanged', async () => {
  let updateCalls = 0;
  const client = {
    databases: {
      retrieve: async () => ({
        properties: { 'LINE User ID': { type: 'rich_text', rich_text: {} } }
      }),
      update: async () => { updateCalls++; }
    }
  };

  const result = await ensureNotionUserIdentityProperty({
    client,
    config: { notionApiKey: 'test-key', notionDatabaseId: 'test-database' }
  });

  assert.equal(result.created, false);
  assert.equal(updateCalls, 0);
});

test('stores the LINE user ID and nickname on new Notion tasks', async () => {
  let createArgs;
  const client = {
    pages: {
      create: async args => {
        createArgs = args;
        return { id: 'task-a' };
      }
    }
  };

  await addNotionTask('งานของเอ', '', 'Medium', null, 'เอ', false, {
    lineUserId: 'line-a',
    client,
    config: { notionDatabaseId: 'test-database' }
  });

  assert.deepEqual(createArgs.properties.Author, {
    rich_text: [{ text: { content: 'เอ' } }]
  });
  assert.deepEqual(createArgs.properties['LINE User ID'], {
    rich_text: [{ text: { content: 'line-a' } }]
  });
});

test('reports every missing, mistyped and incomplete Notion property', async () => {
  const properties = validProperties();
  delete properties.Description;
  properties.Remind = { type: 'rich_text', rich_text: {} };
  properties.Status.select.options = [{ name: 'In Progress' }];
  const client = { databases: { retrieve: async () => ({ properties }) } };

  await assert.rejects(
    validateNotionSchema({
      client,
      config: { notionApiKey: 'test-key', notionDatabaseId: 'test-database' }
    }),
    error => {
      assert.match(error.message, /missing "Description" \(rich_text\)/);
      assert.match(error.message, /"Remind" must be checkbox/);
      assert.match(error.message, /"Status" is missing options: To Do, Done/);
      return true;
    }
  );
});

test('treats the unused In Progress status as a startup warning', async () => {
  const properties = validProperties();
  properties.Status.select.options = [{ name: 'To Do' }, { name: 'Done' }];
  const client = { databases: { retrieve: async () => ({ properties }) } };

  const result = await validateNotionSchema({
    client,
    config: { notionApiKey: 'test-key', notionDatabaseId: 'test-database' }
  });

  assert.equal(result.valid, true);
  assert.deepEqual(result.warnings, ['"Status" is missing optional options: In Progress']);
});

test('filters by LINE identity with separate legacy query and migrates matching Author tasks', async () => {
  const queryCalls = [];
  const updates = [];
  const client = {
    databases: {
      query: async args => {
        queryCalls.push(args);
        if (queryCalls.length === 1) {
          return { results: [] };
        }
        return {
          results: [{
            id: 'task-a',
            url: 'https://notion.test/task-a',
            properties: {
              Task: { title: [{ plain_text: 'งานของเอ' }] },
              Status: { select: { name: 'To Do' } },
              Priority: { select: { name: 'High' } },
              Description: { rich_text: [] },
              Author: { rich_text: [{ plain_text: 'เอ' }] },
              'LINE User ID': { rich_text: [] },
              Date: { date: null },
              Remind: { checkbox: false }
            }
          }]
        };
      }
    },
    pages: {
      update: async args => updates.push(args)
    }
  };

  const tasks = await listPendingNotionTasks({
    author: 'เอ',
    lineUserId: 'line-a',
    client,
    config: { notionDatabaseId: 'test-database' }
  });

  assert.deepEqual(queryCalls.map(call => call.filter), [
    {
      and: [
        { property: 'Status', select: { does_not_equal: 'Done' } },
        { property: 'LINE User ID', rich_text: { equals: 'line-a' } }
      ]
    },
    {
      and: [
        { property: 'Status', select: { does_not_equal: 'Done' } },
        { property: 'LINE User ID', rich_text: { is_empty: true } },
        { property: 'Author', rich_text: { equals: 'เอ' } }
      ]
    }
  ]);
  assert.equal(tasks[0].author, 'เอ');
  assert.equal(tasks[0].lineUserId, 'line-a');
  assert.deepEqual(updates, [{
    page_id: 'task-a',
    properties: {
      'LINE User ID': { rich_text: [{ text: { content: 'line-a' } }] }
    }
  }]);
});

test('searches Notion tasks only inside the LINE identity', async () => {
  const queryCalls = [];
  const client = {
    databases: {
      query: async args => {
        queryCalls.push(args);
        return { results: [] };
      }
    }
  };

  await searchNotionTask('เอกสาร', {
    author: 'เอ',
    lineUserId: 'line-a',
    client,
    config: { notionDatabaseId: 'test-database' }
  });

  assert.deepEqual(queryCalls.map(call => call.filter), [
    {
      and: [
        { property: 'Task', title: { contains: 'เอกสาร' } },
        { property: 'LINE User ID', rich_text: { equals: 'line-a' } }
      ]
    },
    {
      and: [
        { property: 'Task', title: { contains: 'เอกสาร' } },
        { property: 'LINE User ID', rich_text: { is_empty: true } },
        { property: 'Author', rich_text: { equals: 'เอ' } }
      ]
    }
  ]);
});
