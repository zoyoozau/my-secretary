const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const MEMPALACE_PATH = process.env.MEMPALACE_PATH || (fs.existsSync('/Users/zoyoozau/Library/Python/3.9/bin/mempalace') 
  ? '/Users/zoyoozau/Library/Python/3.9/bin/mempalace' 
  : 'mempalace'); // Fallback to PATH for Render/Linux environment
const PROJECT_ROOT = path.resolve(__dirname, '..');
const WING = 'secretary_bot';

/**
 * Search MemPalace for relevant context
 * @param {string} query 
 * @returns {string}
 */
function searchMemory(query) {
  try {
    // Sanitize query to avoid command injection
    const sanitizedQuery = query.replace(/"/g, '\\"');
    const command = `${MEMPALACE_PATH} search "${sanitizedQuery}" --wing ${WING}`;
    const output = execSync(command, { encoding: 'utf-8' });
    return output.trim();
  } catch (error) {
    console.error('[Memory Search Error]:', error.message);
    return '';
  }
}

/**
 * Get wake-up context (L0 + L1 memory)
 */
function getWakeUpContext() {
  try {
    const command = `${MEMPALACE_PATH} wake-up --wing ${WING}`;
    const output = execSync(command, { encoding: 'utf-8' });
    return output.trim();
  } catch (error) {
    console.error('[Memory Wake-up Error]:', error.message);
    return '';
  }
}

/**
 * Store a new interaction in memory
 * @param {string} userMsg 
 * @param {string} assistantMsg 
 */
function storeInteraction(userMsg, assistantMsg) {
  try {
    const logDir = path.join(PROJECT_ROOT, 'logs', 'conversations');
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `convo-${timestamp}.txt`;
    const content = `User: ${userMsg}\nAssistant: ${assistantMsg}\n`;
    
    const filePath = path.join(logDir, filename);
    fs.writeFileSync(filePath, content);

    // Mine the new conversation into MemPalace
    // We use --mode convos to tell MemPalace it's a conversation history
    const command = `${MEMPALACE_PATH} mine "${logDir}" --mode convos --wing ${WING}`;
    execSync(command);
  } catch (error) {
    console.error('[Memory Store Error]:', error.message);
  }
}

module.exports = {
  searchMemory,
  getWakeUpContext,
  storeInteraction
};
