require('dotenv').config();
const { GoogleGenerativeAI } = require('@google/generative-ai');

async function testVariation(name, modelName) {
  const apiKey = 'AIzaSyD1jZAIsBe6cjIMNVN8J1ygGMXozcGNbBI';
  console.log(`--- Testing ${name} (${modelName}) ---`);
  
  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: modelName });
    
    const result = await model.generateContent("Hi");
    const response = await result.response;
    console.log(`✅ Success: ${response.text().substring(0, 30)}...`);
    return true;
  } catch (error) {
    console.error(`❌ Failed: ${error.message}`);
    return false;
  }
}

async function runTests() {
  await testVariation("Flash Latest", "gemini-flash-latest");
  await testVariation("Flash 2.0", "gemini-2.0-flash");
}

runTests();
