const { setShortTerm, getShortTerm, pushToList, getList, rememberExperience, recallExperiences, rememberIncident } = require('./memory');
const { ANIMAL_NAMES, HOSTILE_NAMES, LOG_NAMES } = require('../constants');

const KEYS = {
  DIALOGUE: 'james:dialogue',
  DEEP_GUT: 'james:deep_gut',
  SURVIVAL: 'james:survival',
  LAST_FAST: 'james:fast:latest',
  PENDING_CHAT: 'james:chat:pending',
  DEEP_CURSOR: 'james:deep:cursor',
  GOAL_QUEUE: 'james:goal_queue',
  CURRENT_GOAL: 'james:current_goal',
};

/**
 * mind.js — shared inner monologue between conscious (fast) and gut (deep) voices.
 * KeyDB keeps the brain "hot"; Qdrant stores important episodes.
 */

async function recordExchange(speaker, text, meta = {}) {
  const entry = { speaker, text, ts: Date.now(), ...meta };
  await pushToList(KEYS.DIALOGUE, entry, 40);

  if (speaker === 'conscious') {
    await setShortTerm(KEYS.LAST_FAST, entry, 300);
  }
  return entry;
}

async function getDialogue(limit = 12) {
  const list = await getList(KEYS.DIALOGUE, limit);
  return list.reverse();
}

function formatDialogue(entries) {
  if (!entries.length) return '(mind quiet — just spawned)';
  return entries.map((e) => {
    const label = e.speaker === 'gut' ? 'Gut' : e.speaker === 'deep' ? 'Deep gut' : e.speaker === 'conscious' ? 'Me' : e.speaker;
    const extra = e.action ? ` → ${e.action} ${e.target || ''}` : '';
    return `${label}: ${e.text}${extra}`;
  }).join('\n');
}

async function setDeepGut(wisdom) {
  await setShortTerm(KEYS.DEEP_GUT, { ...wisdom, ts: Date.now() }, 600);
  await recordExchange('deep', wisdom.gut || wisdom.summary || '', { verdict: wisdom.verdict });
}

async function getDeepGut() {
  return getShortTerm(KEYS.DEEP_GUT);
}

async function setSurvivalInstinct(text) {
  await setShortTerm(KEYS.SURVIVAL, { text, ts: Date.now() }, 300);
}

async function getSurvivalInstinct() {
  const s = await getShortTerm(KEYS.SURVIVAL);
  return s?.text || 'Survive. Eat when hungry. Fear the dark and pain. Build shelter. Protect yourself.';
}

async function queueChat(username, message) {
  await setShortTerm(KEYS.PENDING_CHAT, { username, message, ts: Date.now() }, 120);
}

async function takePendingChat() {
  const chat = await getShortTerm(KEYS.PENDING_CHAT);
  if (chat) await setShortTerm(KEYS.PENDING_CHAT, null, 1);
  return chat;
}

async function rememberMoment(text, snapshot, tags = []) {
  await rememberExperience(text, { snapshot: summarizeSnapshot(snapshot), tags });
}

async function recallRelevant(context, limit = 4) {
  return recallExperiences(context, limit);
}

async function rememberConversation(username, message, reply) {
  const text = `${username} said: "${message}" | James replied: "${reply}"`;
  await rememberExperience(text, {
    type: 'chat',
    player: username,
    tags: ['conversation'],
    message,
    reply,
  });
}

async function recallConversation(username, currentMessage, limit = 4) {
  const query = `conversation with ${username} about ${currentMessage}`;
  const memories = await recallExperiences(query, limit, { type: 'chat', player: username });
  if (memories.length) return memories;

  return recallExperiences(query, limit, { player: username });
}

function formatConversationMemories(memories) {
  if (!memories?.length) return '(no past conversations recalled — first time talking?)';
  return memories.map((m) => m.text).join('\n');
}

/** Short rolling window only — full history lives in vector DB */
async function getRecentChatWindow(username, limit = 3) {
  const list = await getList(`james:chat:${username}`, limit);
  return list.reverse().map((e) => e.text).join('\n');
}

function summarizeSnapshot(snap) {
  if (!snap) return {};
  return {
    health: snap.health,
    food: snap.food,
    inventory: (snap.inventory || []).slice(0, 8),
    biome: snap.biome,
    pain: snap.physiology?.pain,
    stress: snap.physiology?.stress,
  };
}

async function getHotChatBuffer(limit = 25) {
  const list = await getList('james:chat:hotbuffer', limit);
  return list.reverse().map((e) => e.text);
}

async function pushHotChatBuffer(text) {
  await pushToList('james:chat:hotbuffer', { text, ts: Date.now() }, 25);
}

async function rememberIncidentWrapper(goal, action, target, result, snap) {
  return rememberIncident(goal, action, target, result, snap);
}

async function getUnprocessedThoughtCount() {
  const cursor = (await getShortTerm(KEYS.DEEP_CURSOR)) || { ts: 0 };
  const dialogue = await getList(KEYS.DIALOGUE, 40);
  return dialogue.filter((e) => e.speaker === 'conscious' && e.ts > cursor.ts).length;
}

async function markDeepProcessed() {
  await setShortTerm(KEYS.DEEP_CURSOR, { ts: Date.now() }, 3600);
}

async function setCurrentGoal(goal) {
  await setShortTerm(KEYS.CURRENT_GOAL, { goal, ts: Date.now() }, 300);
}

async function getCurrentGoal() {
  const entry = await getShortTerm(KEYS.CURRENT_GOAL);
  return entry?.goal || null;
}

async function getGoalQueue() {
  const queue = await getShortTerm(KEYS.GOAL_QUEUE);
  return Array.isArray(queue) ? queue : [];
}

module.exports = {
  recordExchange,
  getDialogue,
  formatDialogue,
  setDeepGut,
  getDeepGut,
  setSurvivalInstinct,
  getSurvivalInstinct,
  queueChat,
  takePendingChat,
  rememberMoment,
  recallRelevant,
  rememberConversation,
  recallConversation,
  formatConversationMemories,
  getRecentChatWindow,
  getUnprocessedThoughtCount,
  markDeepProcessed,
  setCurrentGoal,
  getCurrentGoal,
  getGoalQueue,
  KEYS,
  getHotChatBuffer,
  pushHotChatBuffer,
  rememberIncident: rememberIncidentWrapper,
};
