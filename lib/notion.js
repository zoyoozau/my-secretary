const { Client } = require('@notionhq/client');
const { getConfig } = require('./config');

function getNotionClient() {
  const config = getConfig();
  if (!config || !config.notionApiKey) {
    throw new Error('Notion API Key is missing. Please set NOTION_API_KEY in .env');
  }
  return new Client({ auth: config.notionApiKey });
}

async function addNotionTask(title, description, priority = 'Medium', date = null, creator = 'Unknown', remind = false) {
  const config = getConfig();
  const notion = getNotionClient();
  const databaseId = config.notionDatabaseId;

  if (!databaseId) {
    throw new Error('Notion Database ID is missing. Please set NOTION_DATABASE_ID in .env');
  }

  const now = new Date();
  const createdTimeStr = now.toISOString();

  const properties = {
    'Task': {
      title: [{ text: { content: title } }]
    },
    'Status': {
      select: { name: 'To Do' }
    },
    'Priority': {
      select: { name: priority }
    },
    'Description': {
      rich_text: [{ text: { content: description || '' } }]
    },
    'Author': {
      rich_text: [{ text: { content: creator } }]
    },
    'Created At': {
      date: { start: createdTimeStr }
    },
    'Remind': {
      checkbox: remind
    }
  };

  if (date) {
    properties['Date'] = {
      date: { start: date }
    };
  }

  const response = await notion.pages.create({
    parent: { database_id: databaseId },
    properties: properties
  });

  return response;
}

async function listPendingNotionTasks() {
  const config = getConfig();
  const notion = getNotionClient();
  const databaseId = config.notionDatabaseId;

  if (!databaseId) {
    throw new Error('Notion Database ID is missing.');
  }

  const response = await notion.databases.query({
    database_id: databaseId,
    filter: {
      property: 'Status',
      select: {
        does_not_equal: 'Done'
      }
    },
    sorts: [
      {
        property: 'Priority',
        direction: 'ascending'
      }
    ]
  });

  return response.results.map(page => ({
    id: page.id,
    title: page.properties.Task.title[0]?.plain_text || 'No Title',
    status: page.properties.Status.select?.name,
    priority: page.properties.Priority.select?.name,
    description: page.properties.Description.rich_text[0]?.plain_text || '',
    date: page.properties.Date?.date?.start || null,
    remind: page.properties.Remind?.checkbox || false,
    url: page.url
  }));
}

async function updateNotionTask(pageId, updates = {}) {
  const notion = getNotionClient();
  const properties = {};

  if (updates.status) {
    properties['Status'] = { select: { name: updates.status } };
  }
  if (updates.title) {
    properties['Task'] = { title: [{ text: { content: updates.title } }] };
  }
  if (updates.description !== undefined) {
    properties['Description'] = { rich_text: [{ text: { content: updates.description } }] };
  }
  if (updates.date !== undefined) {
    properties['Date'] = updates.date ? { date: { start: updates.date } } : { date: null };
  }
  if (updates.priority) {
    properties['Priority'] = { select: { name: updates.priority } };
  }
  if (updates.remind !== undefined) {
    properties['Remind'] = { checkbox: updates.remind };
  }

  const response = await notion.pages.update({
    page_id: pageId,
    properties: properties
  });
  return response;
}

async function deleteNotionTask(pageId) {
  const notion = getNotionClient();
  const response = await notion.pages.update({
    page_id: pageId,
    archived: true
  });
  return response;
}

async function searchNotionTask(query) {
  const config = getConfig();
  const notion = getNotionClient();
  const databaseId = config.notionDatabaseId;

  if (!databaseId) {
    throw new Error('Notion Database ID is missing.');
  }

  const response = await notion.databases.query({
    database_id: databaseId,
    filter: {
      property: 'Task',
      title: {
        contains: query
      }
    }
  });

  return response.results.map(page => ({
    id: page.id,
    title: page.properties.Task.title[0]?.plain_text || 'No Title',
    status: page.properties.Status.select?.name,
    priority: page.properties.Priority.select?.name,
    description: page.properties.Description.rich_text[0]?.plain_text || '',
    date: page.properties.Date?.date?.start || null,
    remind: page.properties.Remind?.checkbox || false,
    url: page.url
  }));
}

module.exports = {
  addNotionTask,
  listPendingNotionTasks,
  updateNotionTask,
  deleteNotionTask,
  searchNotionTask
};
