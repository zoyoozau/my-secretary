#!/usr/bin/env node
const { program } = require('commander');
const { addTask, listTasks, updateTask, removeTask } = require('./lib/storage');
const { saveConfig, sendLineMessage } = require('./lib/line');
const { format, isToday, parseISO } = require('date-fns');

program
  .name('moo')
  .description('Your personal secretary (Moo) for daily reminders')
  .version('1.0.0');

program
  .command('add <task>')
  .description('Add a new task')
  .option('-p, --priority <priority>', 'Priority (low, medium, high)', 'medium')
  .option('-t, --time <time>', 'Specific time (HH:mm)')
  .option('-r, --recurring <type>', 'Recurring type (daily, weekly)')
  .action((task, options) => {
    addTask({
      title: task,
      priority: options.priority,
      time: options.time,
      recurring: options.recurring
    });
    console.log(`Task added: ${task}`);
  });

program
  .command('list')
  .description('List all tasks')
  .action(() => {
    const tasks = listTasks();
    if (tasks.length === 0) {
      console.log('No tasks found.');
      return;
    }
    tasks.forEach(t => {
      const status = t.completed ? '[x]' : '[ ]';
      const time = t.time ? `@ ${t.time}` : '';
      const priority = `(${t.priority})`;
      console.log(`${t.id}: ${status} ${priority} ${t.title} ${time}`);
    });
  });

program
  .command('done <id>')
  .description('Mark a task as done')
  .action((id) => {
    updateTask(id, { completed: true });
    console.log(`Task ${id} marked as done.`);
  });

program
  .command('remove <id>')
  .description('Remove a task')
  .action((id) => {
    removeTask(id);
    console.log(`Task ${id} removed.`);
  });

program
  .command('config')
  .description('Configure secretary settings')
  .option('--token <token>', 'LINE Channel Access Token')
  .option('--user <user>', 'LINE User ID')
  .action((options) => {
    const updates = {};
    if (options.token) updates.channelAccessToken = options.token;
    if (options.user) updates.userId = options.user;
    
    if (Object.keys(updates).length > 0) {
      saveConfig(updates);
      console.log('LINE configuration updated.');
    } else {
      console.log('Please provide --token or --user.');
    }
  });

program
  .command('notify-summary')
  .description('Send today\'s summary to LINE')
  .action(async () => {
    const tasks = listTasks();
    const todayTasks = tasks.filter(t => !t.completed); 
    
    if (todayTasks.length === 0) {
      await sendLineMessage('\n[เลขา] วันนี้คุณไม่มีงานค้างครับ พักผ่อนได้!');
      return;
    }

    let message = '\n[เลขา] รายการสิ่งที่ต้องทำวันนี้:\n';
    todayTasks.forEach((t, i) => {
      const time = t.time ? ` [${t.time}]` : '';
      message += `${i + 1}. ${t.title}${time} (ความสำคัญ: ${t.priority})\n`;
    });

    await sendLineMessage(message);
    console.log('Summary sent to LINE.');
  });

program
  .command('notify-check')
  .description('Check for tasks due now and notify')
  .action(async () => {
    const tasks = listTasks();
    const now = format(new Date(), 'HH:mm');
    const dueTasks = tasks.filter(t => !t.completed && t.time === now);

    for (const t of dueTasks) {
      await sendLineMessage(`\n[เลขา] ถึงเวลาทำ: ${t.title} (${t.priority})`);
      console.log(`Notification sent for: ${t.title}`);
    }
  });

program.parse(process.argv);
