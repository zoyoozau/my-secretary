#!/usr/bin/env node
require('dotenv').config();
const { program } = require('commander');
const { addTask, listTasks, updateTask, removeTask } = require('./lib/storage');
const { sendLineMessage } = require('./lib/line');
const { getConfig, saveConfig } = require('./lib/config');
const { getAuthUrl, setToken, listCalendars, listUpcomingEvents } = require('./lib/calendar');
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
  .option('--secret <secret>', 'LINE Channel Secret')
  .option('--gemini <key>', 'Gemini API Key')
  .option('--groq <key>', 'Groq API Key')
  .action((options) => {
    const updates = {};
    if (options.token) updates.channelAccessToken = options.token;
    if (options.user) updates.userId = options.user;
    if (options.secret) updates.channelSecret = options.secret;
    if (options.gemini) updates.geminiApiKey = options.gemini;
    if (options.groq) updates.groqApiKey = options.groq;
    
    if (Object.keys(updates).length > 0) {
      saveConfig(updates);
      console.log('Configuration updated.');
    } else {
      console.log('Please provide --token, --user, --secret, --gemini, or --groq.');
    }
  });

program
  .command('google-config')
  .description('Configure Google Calendar credentials')
  .option('--id <id>', 'Google Client ID')
  .option('--secret <secret>', 'Google Client Secret')
  .action((options) => {
    const updates = {};
    if (options.id) updates.googleClientId = options.id;
    if (options.secret) updates.googleClientSecret = options.secret;
    
    if (Object.keys(updates).length > 0) {
      saveConfig(updates);
      console.log('Google Calendar credentials updated.');
    } else {
      console.log('Please provide --id and --secret.');
    }
  });

program
  .command('google-auth')
  .description('Get Google Calendar authorization URL')
  .action(() => {
    try {
      const url = getAuthUrl();
      console.log('Authorize this app by visiting this url:');
      console.log(url);
    } catch (error) {
      console.error('Error:', error.message);
    }
  });

program
  .command('google-token <code>')
  .description('Set Google Calendar authorization token')
  .action(async (code) => {
    try {
      await setToken(code);
      console.log('Google Calendar token saved successfully!');
    } catch (error) {
      console.error('Error:', error.message);
    }
  });

program
  .command('google-list')
  .description('List upcoming Google Calendar events')
  .action(async () => {
    try {
      const events = await listUpcomingEvents();
      if (events.length === 0) {
        console.log('No upcoming events found.');
        return;
      }
      console.log('Upcoming events:');
      events.forEach(event => {
        const start = event.start.dateTime || event.start.date;
        console.log(`${start} - ${event.summary}`);
      });
    } catch (error) {
      console.error('Error:', error.message);
    }
  });

program
  .command('google-calendars')
  .description('List all available Google Calendars')
  .action(async () => {
    try {
      const calendars = await listCalendars();
      console.log('Available Calendars:');
      calendars.forEach(cal => {
        console.log(`- ${cal.summary} (ID: ${cal.id})`);
      });
    } catch (error) {
      console.error('Error:', error.message);
    }
  });

program
  .command('google-set-calendar <id>')
  .description('Set the calendar ID to use for notifications')
  .action((id) => {
    saveConfig({ selectedCalendarId: id });
    console.log(`Selected calendar updated to: ${id}`);
  });

program
  .command('sync')
  .description('Sync local tasks with GitHub (for automatic notifications)')
  .action(async () => {
    const { execSync } = require('child_process');
    const fs = require('fs');
    const path = require('path');
    const os = require('os');

    try {
      console.log('Syncing tasks to GitHub...');
      
      const localTasksPath = path.join(os.homedir(), '.secretary_tasks.json');
      const projectTasksPath = path.join(process.cwd(), 'tasks.json');
      
      if (fs.existsSync(localTasksPath)) {
        fs.copyFileSync(localTasksPath, projectTasksPath);
      } else {
        fs.writeFileSync(projectTasksPath, '[]');
      }

      execSync('git add tasks.json', { stdio: 'inherit' });
      execSync('git commit -m "Update tasks via moo sync" || echo "No changes to commit"', { stdio: 'inherit' });
      execSync('git push origin main', { stdio: 'inherit' });

      console.log('✅ Sync complete! GitHub Actions will use the updated tasks.');
    } catch (error) {
      console.error('❌ Sync failed:', error.message);
    }
  });

program
  .command('notify-summary')
  .description('Send today\'s summary to LINE')
  .action(async () => {
    const tasks = listTasks();
    const todayTasks = tasks.filter(t => !t.completed); 
    
    let message = '\n[เลขา] รายการสิ่งที่ต้องทำวันนี้:\n';
    
    if (todayTasks.length === 0) {
      message += '- ไม่มีงานค้าง\n';
    } else {
      todayTasks.forEach((t, i) => {
        const time = t.time ? ` [${t.time}]` : '';
        message += `${i + 1}. ${t.title}${time} (ความสำคัญ: ${t.priority})\n`;
      });
    }

    // Add Google Calendar events
    try {
      const config = getConfig();
      if (config && config.googleTokens) {
        const events = await listUpcomingEvents();
        const todayEvents = events.filter(event => {
          const start = event.start.dateTime || event.start.date;
          return isToday(parseISO(start));
        });

        if (todayEvents.length > 0) {
          message += '\n📅 ตารางงานจาก Google Calendar:\n';
          todayEvents.forEach((event, i) => {
            const start = event.start.dateTime ? format(parseISO(event.start.dateTime), 'HH:mm') : 'ทั้งวัน';
            message += `${i + 1}. ${event.summary} [${start}]\n`;
          });
        }
      }
    } catch (error) {
      console.error('Could not fetch Google Calendar events:', error.message);
    }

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
