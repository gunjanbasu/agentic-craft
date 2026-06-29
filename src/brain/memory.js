const { createClient } = require('redis');
const { QdrantClient } = require('@qdrant/js-client-rest');
const axios = require('axios');
const chalk = require('chalk');
const fs = require('fs');
const path = require('path');

const keydbClient = createClient({
  url: process.env.KEYDB_URL || 'redis://127.0.0.1:6379',
});

const qdrantClient = new QdrantClient({
  url: process.env.QDRANT_URL || 'http://127.0.0.1:6333',
});

const COLLECTION = 'mc_experiences';
const EMBED_DIM = 768;
let memoryReady = false;

keydbClient.on('error', (err) => console.error(chalk.red('[KeyDB] Error', err.message)));

async function initMemory() {
  try {
    await keydbClient.connect();
    console.log(chalk.green('[KeyDB] Connected — hot brain memory online.'));

    try {
      const col = await qdrantClient.getCollection(COLLECTION);
      if (col.config?.params?.vectors?.size !== EMBED_DIM) {
        console.log(chalk.yellow('[Qdrant] Recreating collection for nomic-embed-text (768d)...'));
        await qdrantClient.deleteCollection(COLLECTION).catch(() => {});
        throw new Error('recreate');
      }
      console.log(chalk.green('[Qdrant] Long-term memory online.'));
    } catch (_) {
      await qdrantClient.createCollection(COLLECTION, {
        vectors: { size: EMBED_DIM, distance: 'Cosine' },
      });
      console.log(chalk.green(`[Qdrant] Created collection ${COLLECTION}.`));
    }
    memoryReady = true;
  } catch (error) {
    console.error(chalk.red(`[Memory] Init failed: ${error.message} — using KeyDB only.`));
    memoryReady = keydbClient.isOpen;
  }
}

async function embedText(text) {
  const ollamaUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
  const model = process.env.EMBED_MODEL || 'nomic-embed-text';
  try {
    const res = await axios.post(`${ollamaUrl}/api/embeddings`, { model, prompt: text }, { timeout: 15000 });
    return res.data.embedding;
  } catch (e) {
    return null;
  }
}

async function setShortTerm(key, value, expirySeconds = 120) {
  if (!keydbClient.isOpen) return;
  if (value === null || value === undefined) {
    await keydbClient.del(key);
    return;
  }
  await keydbClient.setEx(key, expirySeconds, JSON.stringify(value));
}

async function getShortTerm(key) {
  if (!keydbClient.isOpen) return null;
  const data = await keydbClient.get(key);
  return data ? JSON.parse(data) : null;
}

async function pushToList(key, entry, maxLen = 30) {
  if (!keydbClient.isOpen) return;
  await keydbClient.lPush(key, JSON.stringify(entry));
  await keydbClient.lTrim(key, 0, maxLen - 1);
}

async function getList(key, limit = 20) {
  if (!keydbClient.isOpen) return [];
  const raw = await keydbClient.lRange(key, 0, limit - 1);
  return raw.map((s) => { try { return JSON.parse(s); } catch (_) { return null; } }).filter(Boolean);
}

async function rememberExperience(text, metadata = {}) {
  const entry = { text, ts: Date.now(), ...metadata };
  await pushToList('james:episodes', entry, 50);

  if (metadata.type === 'chat') {
    await pushToList(`james:chat:${metadata.player || 'unknown'}`, entry, 30);
  }

  // Journaling for user visibility
  try {
    const journalDir = path.join(__dirname, 'has', 'sandbox', 'memory');
    if (!fs.existsSync(journalDir)) {
      fs.mkdirSync(journalDir, { recursive: true });
    }
    const journalPath = path.join(journalDir, 'journal.txt');
    const timeStr = new Date(entry.ts).toISOString();
    const typeStr = metadata.type ? `[${metadata.type.toUpperCase()}]` : '[EPISODE]';
    fs.appendFileSync(journalPath, `${timeStr} ${typeStr} ${text}\n`);
  } catch (err) {
    console.error(chalk.gray(`[Memory] Failed to write journal: ${err.message}`));
  }

  if (!memoryReady) return;
  const vector = await embedText(text);
  if (!vector) return;

  try {
    if (metadata.type === 'chat') {
      const existing = await qdrantClient.search(COLLECTION, {
        vector,
        limit: 1,
        score_threshold: 0.95,
        filter: {
          must: [{ key: 'type', match: { value: 'chat' } }]
        }
      });
      if (existing && existing.length > 0) {
        const point = existing[0];
        const currentWeight = point.payload?.weight || 1;
        await qdrantClient.setPayload(COLLECTION, {
          payload: { weight: currentWeight + 1 },
          points: [point.id]
        });
        return;
      }
    }

    await qdrantClient.upsert(COLLECTION, {
      wait: false,
      points: [{ id: Date.now() + Math.floor(Math.random() * 1000), vector, payload: { ...entry, weight: 1 } }],
    });
  } catch (e) {
    console.error(chalk.gray(`[Qdrant] store skip: ${e.message}`));
  }
}

async function recallExperiences(queryText, limit = 4, filter = {}) {
  const episodes = await getList('james:episodes', 30);
  const q = queryText.toLowerCase();

  let keywordHits = episodes.filter((e) => {
    if (filter.type && e.type !== filter.type) return false;
    if (filter.player && e.player !== filter.player) return false;
    if (!e.text) return false;
    if (filter.type === 'knowledge') {
      return q.split(' ').some((w) => w.length > 3 && e.text.toLowerCase().includes(w));
    }
    return e.text.toLowerCase().split(' ').some((w) => w.length > 3 && q.includes(w));
  }).slice(0, limit);

  if (filter.player) {
    const playerEpisodes = await getList(`james:chat:${filter.player}`, 10);
    keywordHits = [...playerEpisodes, ...keywordHits].slice(0, limit);
  }

  if (!memoryReady) return keywordHits;

  const vector = await embedText(queryText);
  if (!vector) return keywordHits;

  try {
    const cacheKey = `recall:${filter.type || 'all'}:${filter.player || ''}:${queryText.substring(0, 50)}`;
    const cached = await getShortTerm(cacheKey);
    if (cached) return cached;

    const results = await qdrantClient.search(COLLECTION, {
      vector,
      limit: limit * 2,
      with_payload: true,
      filter: filter.type ? {
        must: [{ key: 'type', match: { value: filter.type } }],
      } : undefined,
    });

    let parsed = results.map((r) => r.payload).filter(Boolean);
    if (filter.player) {
      parsed = parsed.filter((p) => p.player === filter.player);
    }
    parsed = parsed.slice(0, limit);

    if (parsed.length || keywordHits.length) {
      // Merge recent KeyDB hits with Qdrant long-term hits, ensuring no duplicates by text
      const merged = [...keywordHits, ...parsed];
      const unique = [];
      const seen = new Set();
      for (const m of merged) {
        if (!seen.has(m.text)) {
          seen.add(m.text);
          unique.push(m);
        }
      }
      const finalResult = unique.slice(0, limit);
      await setShortTerm(cacheKey, finalResult, 120);
      return finalResult;
    }
  } catch (_) {}

  return keywordHits;
}

async function rememberIncident(goal, action, target, result, snap) {
  if (!memoryReady) return;
  const text = `Goal: "${goal}" -> ${action} ${target} (${result})`;
  const vector = await embedText(text);
  if (!vector) return;
  
  const payload = {
    type: 'incident',
    goal, action, target, result,
    health: snap?.health,
    food: snap?.food,
    ts: Date.now(),
    text,
  };
  
  try {
    await qdrantClient.upsert(COLLECTION, {
      wait: false,
      points: [{ id: Date.now() + Math.floor(Math.random() * 1000), vector, payload }],
    });
  } catch (e) {
    console.error(chalk.gray(`[Qdrant] store incident skip: ${e.message}`));
  }
}

async function recallIncidents(limit = 10) {
  if (!memoryReady) return [];
  try {
    const results = await qdrantClient.scroll(COLLECTION, {
      limit,
      filter: { must: [{ key: 'type', match: { value: 'incident' } }] },
      with_payload: true,
      with_vector: false,
    });
    return results?.points?.map(p => p.payload) || [];
  } catch (e) {
    return [];
  }
}

async function updateLocation(pos) {
  if (!keydbClient.isOpen || !pos) return;
  await keydbClient.set('james:location', JSON.stringify({
    x: Math.floor(pos.x),
    y: Math.floor(pos.y),
    z: Math.floor(pos.z),
    ts: Date.now()
  }));
}

module.exports = {
  initMemory,
  setShortTerm,
  getShortTerm,
  pushToList,
  getList,
  embedText,
  rememberExperience,
  recallExperiences,
  rememberIncident,
  recallIncidents,
  updateLocation,
  storeExperience: rememberExperience,
  searchMemory: recallExperiences,
};
