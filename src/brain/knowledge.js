const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const chalk = require('chalk');
const { rememberExperience, recallExperiences, getShortTerm, setShortTerm } = require('./memory');

const KNOWLEDGE_DIR = path.join(__dirname, '../../data/knowledge');
const HASH_KEY = 'james:knowledge:file_hashes';

function chunkText(text, maxLen = 450) {
  const paragraphs = text.split(/\n\n+/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let buf = '';

  for (const p of paragraphs) {
    if ((buf + '\n\n' + p).length > maxLen && buf) {
      chunks.push(buf.trim());
      buf = p;
    } else {
      buf = buf ? `${buf}\n\n${p}` : p;
    }
  }
  if (buf) chunks.push(buf.trim());
  return chunks;
}

async function ingestAll() {
  if (!fs.existsSync(KNOWLEDGE_DIR)) return;

  const files = fs.readdirSync(KNOWLEDGE_DIR).filter((f) => f.endsWith('.txt'));
  const prevHashes = (await getShortTerm(HASH_KEY)) || {};
  const newHashes = {};
  let ingested = 0;

  for (const file of files) {
    const fullPath = path.join(KNOWLEDGE_DIR, file);
    const content = fs.readFileSync(fullPath, 'utf8');
    const hash = crypto.createHash('md5').update(content).digest('hex');
    newHashes[file] = hash;

    if (prevHashes[file] === hash) continue;

    const chunks = chunkText(content);
    for (let i = 0; i < chunks.length; i++) {
      await rememberExperience(chunks[i], {
        type: 'knowledge',
        source: file,
        chunk: i,
        tags: ['knowledge', file.replace('.txt', '')],
      });
      ingested++;
    }
    console.log(chalk.green(`[Knowledge] Ingested ${chunks.length} chunks from ${file}`));
  }

  await setShortTerm(HASH_KEY, newHashes, 86400 * 7);
  if (ingested === 0) {
    console.log(chalk.gray('[Knowledge] All knowledge files up to date.'));
  }
}

async function recallForSituation(snap, state) {
  const query = [
    `minecraft survival food ${snap.food} health ${snap.health}`,
    state.hasFood ? 'eat food inventory' : 'hunt explore animals',
    state.lastActionResult || '',
    state.recentDone || '',
    (snap.vision?.entities || []).map((e) => e.name).join(' '),
  ].join(' ');

  const hits = await recallExperiences(query, 4, { type: 'knowledge' });
  if (!hits.length) return '';
  return hits.map((h) => h.text).join('\n---\n');
}

module.exports = { ingestAll, recallForSituation, chunkText };
