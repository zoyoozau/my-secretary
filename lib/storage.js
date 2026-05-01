const fs = require('fs');
const path = require('path');
const os = require('os');

const STORAGE_PATH = process.env.GITHUB_ACTIONS 
  ? path.join(process.cwd(), 'tasks.json')
  : path.join(os.homedir(), '.secretary_tasks.json');

function readTasks() {
  if (!fs.existsSync(STORAGE_PATH)) {
    return [];
  }
  const data = fs.readFileSync(STORAGE_PATH, 'utf8');
  return JSON.parse(data);
}

function saveTasks(tasks) {
  fs.writeFileSync(STORAGE_PATH, JSON.stringify(tasks, null, 2));
}

function addTask(task) {
  const tasks = readTasks();
  tasks.push({
    id: Date.now().toString(),
    createdAt: new Date().toISOString(),
    completed: false,
    ...task
  });
  saveTasks(tasks);
}

function listTasks() {
  return readTasks();
}

function updateTask(id, updates) {
  let tasks = readTasks();
  tasks = tasks.map(t => t.id === id ? { ...t, ...updates } : t);
  saveTasks(tasks);
}

function removeTask(id) {
  let tasks = readTasks();
  tasks = tasks.filter(t => t.id !== id);
  saveTasks(tasks);
}

module.exports = {
  readTasks,
  saveTasks,
  addTask,
  listTasks,
  updateTask,
  removeTask
};
