require('dotenv').config();
const { GoogleGenerativeAI } = require('@google/generative-ai');
const axios = require('axios');

async function listModels() {
  const apiKey = 'AIzaSyD1jZAIsBe6cjIMNVN8J1ygGMXozcGNbBI';
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`;
  
  try {
    console.log('Fetching available models...');
    const response = await axios.get(url);
    console.log('Available Models:');
    response.data.models.forEach(m => console.log(`- ${m.name}`));
  } catch (error) {
    console.error('❌ Failed to list models:', error.response ? error.response.data : error.message);
  }
}

listModels();
