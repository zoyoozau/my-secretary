const { google } = require('googleapis');
const { getConfig, saveConfig } = require('./config');

// Using a single comprehensive scope string
const SCOPES = ['https://www.googleapis.com/auth/calendar'];

function getOAuth2Client() {
  const config = getConfig();
  if (!config || !config.googleClientId || !config.googleClientSecret) {
    throw new Error('Google Calendar credentials missing. Use "moo google-config" first.');
  }

  const oAuth2Client = new google.auth.OAuth2(
    config.googleClientId,
    config.googleClientSecret,
    'http://127.0.0.1'
  );

  // Listen for token updates and save them
  oAuth2Client.on('tokens', (tokens) => {
    if (tokens.refresh_token) {
      // Store the new tokens
      const currentTokens = getConfig().googleTokens || {};
      saveConfig({ 
        googleTokens: { ...currentTokens, ...tokens } 
      });
    } else {
      // If no new refresh_token, just update the access_token
      const currentTokens = getConfig().googleTokens || {};
      saveConfig({ 
        googleTokens: { ...currentTokens, access_token: tokens.access_token, expiry_date: tokens.expiry_date } 
      });
    }
  });

  return oAuth2Client;
}

function getAuthUrl() {
  const oAuth2Client = getOAuth2Client();
  return oAuth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    redirect_uri: 'http://127.0.0.1',
    prompt: 'consent'
  });
}

async function setToken(code) {
  const oAuth2Client = getOAuth2Client();
  const { tokens } = await oAuth2Client.getToken(code);
  saveConfig({ googleTokens: tokens });
  return tokens;
}

async function listCalendars() {
  const config = getConfig();
  if (!config || !config.googleTokens) {
    throw new Error('Google Calendar not authenticated. Use "moo google-auth" first.');
  }

  const oAuth2Client = getOAuth2Client();
  oAuth2Client.setCredentials(config.googleTokens);

  const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
  const res = await calendar.calendarList.list();
  return res.data.items;
}

async function listUpcomingEvents() {
  const config = getConfig();
  if (!config || !config.googleTokens) {
    console.error('[CALENDAR ERROR]: No googleTokens found in config.');
    throw new Error('Google Calendar not authenticated. Use "moo google-auth" first.');
  }

  const oAuth2Client = getOAuth2Client();
  oAuth2Client.setCredentials(config.googleTokens);

  const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
  const calendarId = config.selectedCalendarId || 'primary';
  
  console.log(`[CALENDAR]: Fetching events for calendarId: ${calendarId}`);

  try {
    const res = await calendar.events.list({
      calendarId: calendarId,
      timeMin: new Date().toISOString(),
      maxResults: 20,
      singleEvents: true,
      orderBy: 'startTime',
    });

    return res.data.items || [];
  } catch (error) {
    console.error(`[CALENDAR ERROR]: Failed to list events for ${calendarId}:`, error.message);
    if (calendarId !== 'primary') {
      console.log('[CALENDAR]: Retrying with "primary" calendar...');
      const res = await calendar.events.list({
        calendarId: 'primary',
        timeMin: new Date().toISOString(),
        maxResults: 20,
        singleEvents: true,
        orderBy: 'startTime',
      });
      return res.data.items || [];
    }
    throw error;
  }
}

async function createEvent(summary, startTime, endTime) {
  const config = getConfig();
  if (!config || !config.googleTokens) {
    console.error('[CALENDAR ERROR]: No googleTokens found in config.');
    throw new Error('Google Calendar not authenticated.');
  }

  const oAuth2Client = getOAuth2Client();
  oAuth2Client.setCredentials(config.googleTokens);

  const calendar = google.calendar({ version: 'v3', auth: oAuth2Client });
  const calendarId = config.selectedCalendarId || 'primary';

  console.log(`[CALENDAR]: Creating event in calendarId: ${calendarId}`);

  const event = {
    summary: summary,
    start: {
      dateTime: startTime,
      timeZone: 'Asia/Bangkok',
    },
    end: {
      dateTime: endTime,
      timeZone: 'Asia/Bangkok',
    },
  };

  try {
    const res = await calendar.events.insert({
      calendarId: calendarId,
      resource: event,
    });

    return res.data;
  } catch (error) {
    console.error(`[CALENDAR ERROR]: Failed to create event in ${calendarId}:`, error.message);
    if (calendarId !== 'primary') {
      console.log('[CALENDAR]: Retrying create in "primary" calendar...');
      const res = await calendar.events.insert({
        calendarId: 'primary',
        resource: event,
      });
      return res.data;
    }
    throw error;
  }
}

module.exports = {
  getAuthUrl,
  setToken,
  listCalendars,
  listUpcomingEvents,
  createEvent
};
