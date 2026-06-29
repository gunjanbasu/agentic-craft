/**
 * value_memory.js
 * LanceDB-backed importance/value tagging system.
 * James can mark players, locations, and entities as important/dangerous/interesting.
 */
const lancedb = require('@lancedb/lancedb');
const path = require('path');
const chalk = require('chalk');

const DB_PATH = path.join(__dirname, '../../data/lancedb_values');
let table = null;

// In-memory cache for fast lookups (synced to LanceDB)
const memoryCache = new Map(); // key → { importance, tags, notes }

async function init() {
  try {
    const db = await lancedb.connect(DB_PATH);
    const names = await db.tableNames();
    if (!names.includes('values')) {
      table = await db.createTable('values', [{ vector: Array(8).fill(0), key: '__init__', importance: 0.0, tags: '[]', notes: '' }]);
      console.log(chalk.green('[ValueMemory] Created new values table.'));
    } else {
      table = await db.openTable('values');
      // Load cache
      const rows = await table.query().limit(200).toArray();
      for (const r of rows) {
        if (r.key !== '__init__') {
          memoryCache.set(r.key, { importance: r.importance, tags: JSON.parse(r.tags || '[]'), notes: r.notes });
        }
      }
      console.log(chalk.green(`[ValueMemory] Loaded ${memoryCache.size} memories.`));
    }
  } catch (e) {
    console.error(chalk.red(`[ValueMemory] Init failed: ${e.message}`));
  }
}

// Encode a key into a simple hash vector for similarity search
function keyToVector(key) {
  const v = Array(8).fill(0);
  for (let i = 0; i < Math.min(key.length, 8); i++) {
    v[i] = key.charCodeAt(i) / 127.0;
  }
  return v;
}

/**
 * Tag something as important/unimportant.
 * @param {string} key - e.g. "player:MINExBlock", "location:10,64,-5", "mob:zombie"
 * @param {number} importance - -1.0 (avoid) to 1.0 (very important)
 * @param {string[]} tags - e.g. ['friendly', 'gave_food'] or ['hostile', 'hurt_me']
 * @param {string} newNote - free text note
 */
async function tag(key, importance, tags = [], newNote = '') {
  let existing = memoryCache.get(key) || { importance: 0, tags: [], notes: '' };
  
  // Combine tags and deduplicate
  const mergedTags = [...new Set([...existing.tags, ...tags])];
  
  // Append new notes, keep last 3 sentences to avoid bloat
  let mergedNotes = existing.notes;
  if (newNote) {
    const parts = (mergedNotes + ' | ' + newNote).split(' | ').filter(x => x.trim().length > 0);
    mergedNotes = parts.slice(-3).join(' | '); // keep latest 3 memories
  }

  // Smooth the importance (learning rate)
  const newImportance = existing.importance === 0 ? importance : (existing.importance * 0.5 + importance * 0.5);

  const entry = { importance: newImportance, tags: mergedTags, notes: mergedNotes };
  memoryCache.set(key, entry);

  if (!table) return;
  try {
    await table.add([{
      vector: keyToVector(key),
      key,
      importance: newImportance,
      tags: JSON.stringify(mergedTags),
      notes: mergedNotes
    }]);
    console.log(chalk.gray(`[ValueMemory] Tagged ${key} (Trust: ${newImportance.toFixed(2)}) -> ${newNote}`));
  } catch (e) { /* ignore */ }
}

/**
 * Get the memory for a key. Returns null if unknown.
 */
function recall(key) {
  return memoryCache.get(key) ?? null;
}

/**
 * Get importance score (0-1) for a key. Returns 0.5 (neutral) if unknown.
 */
function getImportance(key) {
  return memoryCache.get(key)?.importance ?? 0.5;
}

/**
 * Summarize all memories as a string for the LLM context.
 */
function summarize() {
  if (memoryCache.size === 0) return 'None.';
  
  const lines = [];
  for (const [key, val] of memoryCache.entries()) {
    let attitude = 'neutral';
    if (val.importance < -0.5) attitude = 'TERRIFIED OF';
    else if (val.importance < -0.1) attitude = 'dislikes/avoids';
    else if (val.importance > 0.6) attitude = 'DEEPLY TRUSTS';
    else if (val.importance > 0.2) attitude = 'likes';
    
    // e.g. "player:MINExBlocK -> DEEPLY TRUSTS (friend) Notes: He fed me while exploring."
    lines.push(`- ${key}: ${attitude} (Tags: ${val.tags.join(',')}) | Memories: ${val.notes}`);
  }
  return lines.join('\n');
}

module.exports = { init, tag, recall, getImportance, summarize };
