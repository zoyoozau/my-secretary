const assert = require('node:assert/strict');
const test = require('node:test');

const { REQUIRED_NOTION_PROPERTIES, listPendingNotionTasks, validateNotionSchema } = require('../lib/notion');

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
  assert.equal(result.propertyCount, 8);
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

test('filters pending Notion tasks by the exact Author value when requested', async () => {
  let query;
  const client = {
    databases: {
      query: async args => {
        query = args;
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
              Date: { date: null },
              Remind: { checkbox: false }
            }
          }]
        };
      }
    }
  };

  const tasks = await listPendingNotionTasks({
    author: 'เอ',
    client,
    config: { notionDatabaseId: 'test-database' }
  });

  assert.deepEqual(query.filter, {
    and: [
      { property: 'Status', select: { does_not_equal: 'Done' } },
      { property: 'Author', rich_text: { equals: 'เอ' } }
    ]
  });
  assert.equal(tasks[0].author, 'เอ');
});
