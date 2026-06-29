const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const chalk = require('chalk');

const dbPath = path.join(__dirname, '..', '..', 'spatial.db');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error(chalk.red('[Spatial Memory] Failed to connect to SQLite:', err.message));
  } else {
    console.log(chalk.green('[Spatial Memory] SQLite connected.'));
  }
});

// Initialize tables
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS placed_blocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    z REAL NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  
  db.run(`CREATE TABLE IF NOT EXISTS broken_blocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    z REAL NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
});

function logPlacedBlock(name, position) {
  if (!position) return;
  db.run(
    `INSERT INTO placed_blocks (name, x, y, z) VALUES (?, ?, ?, ?)`,
    [name, position.x, position.y, position.z],
    (err) => {
      if (err) console.error(chalk.red('[Spatial Memory] logPlacedBlock error:', err.message));
    }
  );
}

function logBrokenBlock(name, position) {
  if (!position) return;
  db.run(
    `INSERT INTO broken_blocks (name, x, y, z) VALUES (?, ?, ?, ?)`,
    [name, position.x, position.y, position.z],
    (err) => {
      if (err) console.error(chalk.red('[Spatial Memory] logBrokenBlock error:', err.message));
    }
  );
}

function findNearestPlacedBlock(name, currentPos, callback) {
  if (!currentPos) {
    callback(null);
    return;
  }
  
  // Use a simple bounding box or scan all if the DB is small
  db.all(
    `SELECT name, x, y, z, 
     ((x - ?) * (x - ?) + (y - ?) * (y - ?) + (z - ?) * (z - ?)) as dist_sq 
     FROM placed_blocks 
     WHERE name = ? 
     ORDER BY dist_sq ASC LIMIT 1`,
    [currentPos.x, currentPos.x, currentPos.y, currentPos.y, currentPos.z, currentPos.z, name],
    (err, rows) => {
      if (err) {
        console.error(chalk.red('[Spatial Memory] findNearest error:', err.message));
        callback(null);
      } else {
        if (rows && rows.length > 0) {
          callback(rows[0]);
        } else {
          callback(null);
        }
      }
    }
  );
}

function getRecentPlacedBlocks(limit, callback) {
  db.all(
    `SELECT name, x, y, z, timestamp FROM placed_blocks ORDER BY timestamp DESC LIMIT ?`,
    [limit],
    (err, rows) => {
      if (err) {
        callback([]);
      } else {
        callback(rows || []);
      }
    }
  );
}

module.exports = {
  logPlacedBlock,
  logBrokenBlock,
  findNearestPlacedBlock,
  getRecentPlacedBlocks
};
