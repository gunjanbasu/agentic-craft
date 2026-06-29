const fs   = require('fs');
const path = require('path');

// ── Setup log file ───────────────────────────────────────────────
// __dirname = src/logger  →  go up two levels to project root
const LOG_DIR = path.join(__dirname, '..', '..', 'logs');
if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });

const SESSION_TIMESTAMP = Date.now();
const LOG_FILE = path.join(LOG_DIR, `${SESSION_TIMESTAMP}.log`);
const logStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });

// ── Helpers ──────────────────────────────────────────────────────
function timestamp() {
  return new Date().toISOString();
}

function writeToFile(tag, data) {
  const line = JSON.stringify({ ts: timestamp(), tag, ...data });
  logStream.write(line + '\n');
}

// ── Public API ───────────────────────────────────────────────────
function logEvent(tag, message, data = {}) {
  writeToFile(tag, { message, ...data });
}

function logSensorSnapshot(snapshot) {
  writeToFile('SENSOR_SNAPSHOT', snapshot);
}

module.exports = { logEvent, logSensorSnapshot, LOG_FILE };
