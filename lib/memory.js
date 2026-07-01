const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Redis } = require('@upstash/redis');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_MEMORY_PATH = path.join(PROJECT_ROOT, 'data', 'memory.json');
const DEFAULT_REDIS_KEY = 'secretary-bot:memory:v1';
const MAX_FACT_LENGTH = 500;
const MAX_PROJECT_NAME_LENGTH = 150;
const MAX_PROJECT_FIELD_LENGTH = 2000;
const DEFAULT_LIMIT = 12;
const COMMUNITY_PROJECT_FIELDS = [
  'area',
  'targetGroup',
  'problem',
  'localAssets',
  'budget',
  'stakeholders',
  'indicators',
  'deadline'
];
const COMMUNITY_PROJECT_FIELD_LABELS = {
  area: 'พื้นที่',
  targetGroup: 'กลุ่มเป้าหมาย',
  problem: 'ปัญหา',
  localAssets: 'ภูมิปัญญา/วัตถุดิบในพื้นที่',
  budget: 'งบประมาณ',
  stakeholders: 'ผู้มีส่วนได้ส่วนเสีย',
  indicators: 'ตัวชี้วัด',
  deadline: 'กำหนดส่ง'
};

function getMemoryFilePath(env = process.env) {
  return env.MEMORY_FILE_PATH || DEFAULT_MEMORY_PATH;
}

function createEmptyMemory() {
  return { version: 2, facts: [], communityProjects: [] };
}

function normalizeMemory(parsed) {
  if (!parsed || !Array.isArray(parsed.facts)) {
    throw new Error('Memory data is invalid: expected a facts array.');
  }
  if (parsed.communityProjects !== undefined && !Array.isArray(parsed.communityProjects)) {
    throw new Error('Memory data is invalid: expected a communityProjects array.');
  }
  return {
    version: 2,
    facts: parsed.facts,
    communityProjects: parsed.communityProjects || []
  };
}

function normalizeText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

class FileMemoryStore {
  constructor(filePath = getMemoryFilePath()) {
    this.filePath = filePath;
    this.backend = 'file';
  }

  async load() {
    if (!fs.existsSync(this.filePath)) return createEmptyMemory();
    try {
      return normalizeMemory(JSON.parse(fs.readFileSync(this.filePath, 'utf8')));
    } catch (error) {
      throw new Error(`Memory file is unreadable: ${error.message}`);
    }
  }

  async save(memory) {
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, `${JSON.stringify(memory, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tempPath, this.filePath);
  }

  async ensureReady() {
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true });
    fs.accessSync(directory, fs.constants.R_OK | fs.constants.W_OK);
    await this.load();
    return { backend: this.backend };
  }
}

class UpstashMemoryStore {
  constructor(redis, key = DEFAULT_REDIS_KEY) {
    this.redis = redis;
    this.key = key;
    this.backend = 'upstash';
  }

  async load() {
    const value = await this.redis.get(this.key);
    if (value === null || value === undefined) return createEmptyMemory();
    try {
      const parsed = typeof value === 'string' ? JSON.parse(value) : value;
      return normalizeMemory(parsed);
    } catch (error) {
      throw new Error(`Upstash memory data is unreadable: ${error.message}`);
    }
  }

  async save(memory) {
    await this.redis.set(this.key, memory);
  }

  async ensureReady() {
    await this.redis.ping();
    await this.load();
    return { backend: this.backend };
  }
}

function createMemoryStore({ env = process.env, redis } = {}) {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (Boolean(url) !== Boolean(token)) {
    throw new Error('UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be configured together.');
  }
  if (url && token) {
    const client = redis || new Redis({ url, token });
    return new UpstashMemoryStore(client, env.UPSTASH_MEMORY_KEY || DEFAULT_REDIS_KEY);
  }
  return new FileMemoryStore(getMemoryFilePath(env));
}

function containsSensitiveCredential(text) {
  return /(api[ _-]?key|access[ _-]?token|refresh[ _-]?token|password|secret|otp|รหัสผ่าน|รหัส otp)/i.test(text);
}

function scoreFact(item, query) {
  if (!query) return 0;
  const fact = normalizeText(item.fact).toLocaleLowerCase('th-TH');
  const normalizedQuery = normalizeText(query).toLocaleLowerCase('th-TH');
  if (!normalizedQuery) return 0;

  let score = fact.includes(normalizedQuery) ? 10 : 0;
  const tokens = normalizedQuery.split(/[^\p{L}\p{N}]+/u).filter(token => token.length >= 2);
  for (const token of tokens) {
    if (fact.includes(token)) score += 1;
  }
  return score;
}

function scoreCommunityProject(project, query) {
  const normalizedQuery = normalizeText(query).toLocaleLowerCase('th-TH');
  if (!normalizedQuery) return 0;
  const name = normalizeText(project.name).toLocaleLowerCase('th-TH');
  const searchable = [project.name, ...COMMUNITY_PROJECT_FIELDS.map(field => project[field])]
    .map(normalizeText)
    .join(' ')
    .toLocaleLowerCase('th-TH');
  let score = name === normalizedQuery ? 100 : name.includes(normalizedQuery) ? 20 : 0;
  const tokens = normalizedQuery.split(/[^\p{L}\p{N}]+/u).filter(token => token.length >= 2);
  for (const token of tokens) {
    if (searchable.includes(token)) score += 1;
  }
  return score;
}

function getMissingCommunityProjectFields(project) {
  return COMMUNITY_PROJECT_FIELDS.filter(field => !normalizeText(project[field]));
}

function getMissingCommunityProjectFieldLabels(project) {
  return getMissingCommunityProjectFields(project).map(field => COMMUNITY_PROJECT_FIELD_LABELS[field]);
}

function formatCommunityProjectContext(project) {
  const details = COMMUNITY_PROJECT_FIELDS
    .filter(field => normalizeText(project[field]))
    .map(field => `${COMMUNITY_PROJECT_FIELD_LABELS[field]}: ${normalizeText(project[field])}`)
    .join('; ');
  const missing = getMissingCommunityProjectFields(project)
    .map(field => COMMUNITY_PROJECT_FIELD_LABELS[field])
    .join(', ');
  return `- ${project.name}${details ? ` — ${details}` : ''}${missing ? ` (ยังขาด: ${missing})` : ''}`;
}

function createMemoryService({ env = process.env, store = createMemoryStore({ env }) } = {}) {
  let operationQueue = Promise.resolve();
  const run = operation => {
    const result = operationQueue.then(operation, operation);
    operationQueue = result.then(() => undefined, () => undefined);
    return result;
  };

  async function rememberFact(fact, category = 'general', source = 'line') {
    return run(async () => {
      const normalizedFact = normalizeText(fact);
      const normalizedCategory = normalizeText(category) || 'general';
      if (!normalizedFact) throw new Error('Memory fact cannot be empty.');
      if (normalizedFact.length > MAX_FACT_LENGTH) {
        throw new Error(`Memory fact is too long (maximum ${MAX_FACT_LENGTH} characters).`);
      }
      if (containsSensitiveCredential(normalizedFact)) {
        throw new Error('Refusing to store credentials or authentication secrets in memory.');
      }

      const memory = await store.load();
      const now = new Date().toISOString();
      const duplicate = memory.facts.find(item =>
        normalizeText(item.fact).toLocaleLowerCase('th-TH') === normalizedFact.toLocaleLowerCase('th-TH')
      );
      if (duplicate) {
        duplicate.category = normalizedCategory;
        duplicate.source = source;
        duplicate.updatedAt = now;
        await store.save(memory);
        return { created: false, fact: duplicate };
      }

      const entry = {
        id: crypto.randomUUID(),
        category: normalizedCategory,
        fact: normalizedFact,
        source,
        createdAt: now,
        updatedAt: now
      };
      memory.facts.push(entry);
      await store.save(memory);
      return { created: true, fact: entry };
    });
  }

  async function listMemories(query = '', limit = DEFAULT_LIMIT) {
    return run(async () => {
      const safeLimit = Math.max(1, Math.min(Number(limit) || DEFAULT_LIMIT, 50));
      const memory = await store.load();
      return memory.facts
        .map(item => ({ item, score: scoreFact(item, query) }))
        .sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return String(b.item.updatedAt || '').localeCompare(String(a.item.updatedAt || ''));
        })
        .slice(0, safeLimit)
        .map(({ item }) => item);
    });
  }

  async function forgetMemory(queryOrId) {
    return run(async () => {
      const query = normalizeText(queryOrId);
      if (!query) throw new Error('Memory id or search text is required.');
      const memory = await store.load();
      const normalizedQuery = query.toLocaleLowerCase('th-TH');
      const removed = memory.facts.filter(item =>
        item.id === query || normalizeText(item.fact).toLocaleLowerCase('th-TH').includes(normalizedQuery)
      );
      if (removed.length === 0) return [];
      const removedIds = new Set(removed.map(item => item.id));
      memory.facts = memory.facts.filter(item => !removedIds.has(item.id));
      await store.save(memory);
      return removed;
    });
  }

  async function upsertCommunityProject(input, source = 'line') {
    return run(async () => {
      const payload = input && typeof input === 'object' ? input : {};
      const projectName = normalizeText(payload.name);
      if (!projectName) throw new Error('Community project name is required.');
      if (projectName.length > MAX_PROJECT_NAME_LENGTH) {
        throw new Error(`Community project name is too long (maximum ${MAX_PROJECT_NAME_LENGTH} characters).`);
      }
      if (containsSensitiveCredential(projectName)) {
        throw new Error('Refusing to store credentials or authentication secrets in memory.');
      }

      const updates = {};
      for (const field of COMMUNITY_PROJECT_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(payload, field)) continue;
        const value = normalizeText(payload[field]);
        if (!value) continue;
        if (value.length > MAX_PROJECT_FIELD_LENGTH) {
          throw new Error(`${field} is too long (maximum ${MAX_PROJECT_FIELD_LENGTH} characters).`);
        }
        if (containsSensitiveCredential(value)) {
          throw new Error('Refusing to store credentials or authentication secrets in memory.');
        }
        updates[field] = value;
      }

      const memory = await store.load();
      const now = new Date().toISOString();
      const normalizedName = projectName.toLocaleLowerCase('th-TH');
      let project = memory.communityProjects.find(item =>
        normalizeText(item.name).toLocaleLowerCase('th-TH') === normalizedName
      );
      const created = !project;
      if (!project) {
        project = {
          id: crypto.randomUUID(),
          name: projectName,
          source,
          createdAt: now,
          updatedAt: now
        };
        memory.communityProjects.push(project);
      }

      Object.assign(project, updates, { source, updatedAt: now });
      await store.save(memory);
      return {
        created,
        project,
        missingFields: getMissingCommunityProjectFields(project),
        missingFieldLabels: getMissingCommunityProjectFieldLabels(project)
      };
    });
  }

  async function listCommunityProjects(query = '', limit = DEFAULT_LIMIT) {
    return run(async () => {
      const safeLimit = Math.max(1, Math.min(Number(limit) || DEFAULT_LIMIT, 50));
      const memory = await store.load();
      return memory.communityProjects
        .map(project => ({ project, score: scoreCommunityProject(project, query) }))
        .filter(item => !normalizeText(query) || item.score > 0)
        .sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return String(b.project.updatedAt || '').localeCompare(String(a.project.updatedAt || ''));
        })
        .slice(0, safeLimit)
        .map(({ project }) => ({
          ...project,
          missingFields: getMissingCommunityProjectFields(project),
          missingFieldLabels: getMissingCommunityProjectFieldLabels(project)
        }));
    });
  }

  async function getMemoryContext(query = '') {
    const facts = await listMemories(query, DEFAULT_LIMIT);
    const projects = await listCommunityProjects(query, 3);
    const sections = [];
    if (facts.length > 0) {
      sections.push(facts.map(item => `- [${item.category}] ${item.fact}`).join('\n'));
    }
    if (projects.length > 0) {
      sections.push(`Project Brief งานชุมชน:\n${projects.map(formatCommunityProjectContext).join('\n')}`);
    }
    return sections.length > 0 ? sections.join('\n\n') : 'ยังไม่มีข้อมูลระยะยาวที่บันทึกไว้';
  }

  return {
    ensureMemoryStorageReady: () => store.ensureReady(),
    forgetMemory,
    getMemoryContext,
    listCommunityProjects,
    listMemories,
    rememberFact,
    upsertCommunityProject,
    store
  };
}

let defaultService;
let defaultSignature;

function getDefaultService() {
  const signature = [
    process.env.UPSTASH_REDIS_REST_URL || '',
    process.env.UPSTASH_REDIS_REST_TOKEN || '',
    process.env.UPSTASH_MEMORY_KEY || '',
    process.env.MEMORY_FILE_PATH || ''
  ].join('\0');
  if (!defaultService || signature !== defaultSignature) {
    defaultService = createMemoryService();
    defaultSignature = signature;
  }
  return defaultService;
}

module.exports = {
  FileMemoryStore,
  UpstashMemoryStore,
  createMemoryService,
  createMemoryStore,
  ensureMemoryStorageReady: (...args) => getDefaultService().ensureMemoryStorageReady(...args),
  forgetMemory: (...args) => getDefaultService().forgetMemory(...args),
  getMemoryContext: (...args) => getDefaultService().getMemoryContext(...args),
  getMemoryFilePath,
  listCommunityProjects: (...args) => getDefaultService().listCommunityProjects(...args),
  listMemories: (...args) => getDefaultService().listMemories(...args),
  rememberFact: (...args) => getDefaultService().rememberFact(...args),
  upsertCommunityProject: (...args) => getDefaultService().upsertCommunityProject(...args)
};
