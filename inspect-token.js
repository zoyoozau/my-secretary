require('dotenv').config();
const axios = require('axios');
const { getConfig } = require('./lib/config');

async function inspectToken() {
  const config = getConfig();
  const token = config.googleTokens.access_token;
  console.log('Inspecting Token:', token.substring(0, 10) + '...');
  
  try {
    const response = await axios.get(`https://www.googleapis.com/oauth2/v1/tokeninfo?access_token=${token}`);
    console.log('Token Info:', JSON.stringify(response.data, null, 2));
  } catch (error) {
    console.error('Error inspecting token:', error.response ? error.response.data : error.message);
  }
}

inspectToken();
