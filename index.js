#!/usr/bin/env node
require('dotenv').config();
const { program } = require('commander');
const { sendLineMessage } = require('./lib/line');
const { getConfig, saveConfig } = require('./lib/config');
const { getAuthUrl, setToken, listCalendars, listUpcomingEvents } = require('./lib/calendar');
const { setupRichMenu, deleteRichMenu } = require('./lib/line');
const { format, isToday, parseISO } = require('date-fns');

program
  .name('moo')
  .description('Your personal secretary (Moo) for daily reminders')
  .version('1.0.0');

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
  .command('setup-menu')
  .description('Setup the LINE Rich Menu for easy access')
  .action(async () => {
    try {
      console.log('Setting up Rich Menu...');
      const richMenuId = await setupRichMenu();
      console.log(`Rich Menu setup complete! ID: ${richMenuId}`);
    } catch (error) {
      console.error('Failed:', error.message);
    }
  });

program
  .command('delete-menu')
  .description('Remove the LINE Rich Menu')
  .action(async () => {
    try {
      console.log('Removing Rich Menu...');
      await deleteRichMenu();
      console.log('Rich Menu removed successfully!');
    } catch (error) {
      console.error('Failed:', error.message);
    }
  });

program.parse(process.argv);
