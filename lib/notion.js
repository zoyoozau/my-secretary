const { Client } = require('@notionhq/client');
const { getConfig } = require('./config');

const REQUIRED_NOTION_PROPERTIES = {
  'Task': 'title',
  'Status': 'select',
  'Priority': 'select',
  'Description': 'rich_text',
  'Author': 'rich_text',
  'Created At': 'date',
  'Date': 'date',
  'Remind': 'checkbox'
};

const REQUIRED_SELECT_OPTIONS = {
  'Status': ['To Do', 'Done'],
  'Priority': ['Low', 'Medium', 'High']
};

const RECOMMENDED_SELECT_OPTIONS = {
  'Status': ['In Progress']
};

function getNotionClient() {
  const config = getConfig();
  if (!config || !config.notionApiKey) {
    throw new Error('Notion API Key is missing. Please set NOTION_API_KEY in .env');
  }
  return new Client({ auth: config.notionApiKey });
}

async function validateNotionSchema({ client, config: suppliedConfig } = {}) {
  const config = suppliedConfig || getConfig();
  if (!config || !config.notionApiKey || !config.notionDatabaseId) {
    throw new Error('Notion schema validation requires NOTION_API_KEY and NOTION_DATABASE_ID.');
  }

  const notion = client || getNotionClient();
  const database = await notion.databases.retrieve({ database_id: config.notionDatabaseId });
  const properties = database.properties || {};
  const issues = [];
  const warnings = [];

  for (const [propertyName, expectedType] of Object.entries(REQUIRED_NOTION_PROPERTIES)) {
    const property = properties[propertyName];
    if (!property) {
      issues.push(`missing "${propertyName}" (${expectedType})`);
      continue;
    }
    if (property.type !== expectedType) {
      issues.push(`"${propertyName}" must be ${expectedType}, found ${property.type || 'unknown'}`);
    }
  }

  for (const [propertyName, requiredOptions] of Object.entries(REQUIRED_SELECT_OPTIONS)) {
    const property = properties[propertyName];
    if (!property || property.type !== 'select') continue;
    const optionNames = new Set((property.select && property.select.options || []).map(option => option.name));
    const missingOptions = requiredOptions.filter(option => !optionNames.has(option));
    if (missingOptions.length > 0) {
      issues.push(`"${propertyName}" is missing options: ${missingOptions.join(', ')}`);
    }
  }

  for (const [propertyName, recommendedOptions] of Object.entries(RECOMMENDED_SELECT_OPTIONS)) {
    const property = properties[propertyName];
    if (!property || property.type !== 'select') continue;
    const optionNames = new Set((property.select && property.select.options || []).map(option => option.name));
    const missingOptions = recommendedOptions.filter(option => !optionNames.has(option));
    if (missingOptions.length > 0) {
      warnings.push(`"${propertyName}" is missing optional options: ${missingOptions.join(', ')}`);
    }
  }

  if (issues.length > 0) {
    throw new Error(`Notion database schema is invalid: ${issues.join('; ')}`);
  }

  return {
    valid: true,
    propertyCount: Object.keys(REQUIRED_NOTION_PROPERTIES).length,
    warnings
  };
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

async function listPendingNotionTasks(options = {}) {
  const { author, client, config: suppliedConfig } = options || {};
  const config = suppliedConfig || getConfig();
  const notion = client || getNotionClient();
  const databaseId = config.notionDatabaseId;

  if (!databaseId) {
    throw new Error('Notion Database ID is missing.');
  }

  const pendingFilter = {
    property: 'Status',
    select: {
      does_not_equal: 'Done'
    }
  };
  const filter = author
    ? {
        and: [
          pendingFilter,
          {
            property: 'Author',
            rich_text: { equals: author }
          }
        ]
      }
    : pendingFilter;

  const response = await notion.databases.query({
    database_id: databaseId,
    filter,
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
    author: (page.properties.Author?.rich_text || []).map(item => item.plain_text || '').join(''),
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
  REQUIRED_NOTION_PROPERTIES,
  addNotionTask,
  listPendingNotionTasks,
  updateNotionTask,
  deleteNotionTask,
  searchNotionTask,
  validateNotionSchema
};
