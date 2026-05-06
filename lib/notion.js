const { Client } = require('@notionhq/client');
const { getConfig } = require('./config');

function getNotionClient() {
  const config = getConfig();
  if (!config || !config.notionApiKey) {
    throw new Error('Notion API Key is missing. Please set NOTION_API_KEY in .env');
  }
  return new Client({ auth: config.notionApiKey });
}

async function addNotionTask(title, description, priority = 'Medium') {
  const config = getConfig();
  const notion = getNotionClient();
  const databaseId = config.notionDatabaseId;

  if (!databaseId) {
    throw new Error('Notion Database ID is missing. Please set NOTION_DATABASE_ID in .env');
  }

  const response = await notion.pages.create({
    parent: { database_id: databaseId },
    properties: {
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
      }
    }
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
    url: page.url
  }));
}

async function updateNotionTask(pageId, status) {
  const notion = getNotionClient();
  const response = await notion.pages.update({
    page_id: pageId,
    properties: {
      'Status': {
        select: { name: status }
      }
    }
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

async function syncLocalTasksToNotion() {
  const storage = require('./storage');
  const tasks = storage.readTasks();
  if (tasks.length === 0) return { synced: 0 };

  let syncedCount = 0;
  let remainingTasks = [];

  for (const task of tasks) {
    try {
      // Sync only uncompleted tasks
      if (!task.completed) {
        await addNotionTask(
          task.title,
          `[Synced] ${task.description || ''}\nเวลาที่บันทึกไว้: ${task.time || 'ไม่ระบุ'}`,
          task.priority ? (task.priority.charAt(0).toUpperCase() + task.priority.slice(1)) : 'Medium'
        );
        syncedCount++;
      }
      // Successfully synced or completed tasks are NOT added back to remainingTasks (they are "deleted")
    } catch (error) {
      console.error(`[Sync Error] Failed to sync task: ${task.title}`, error.message);
      remainingTasks.push(task); // Keep it to try again later if failed
    }
  }

  storage.saveTasks(remainingTasks);
  return { synced: syncedCount, remaining: remainingTasks.length };
}

module.exports = {
  addNotionTask,
  listPendingNotionTasks,
  updateNotionTask,
  deleteNotionTask,
  syncLocalTasksToNotion
};
