const fs = require('fs');
const path = require('path');
const chalk = require('chalk');
const { think, executeGoal } = require('./llm');
const { initMemory } = require('./memory');
const muscleMemory = require('./muscle_memory');
const muscles = require('../body/muscles');
const executor = require('./has/executor');
const valueMemory = require('./value_memory');
const mind = require('./mind');
const knowledge = require('./knowledge');
const planner = require('./planner');
const { crystallizeSimpleReflex, reflectAndMutate } = require('./learning');
const { getConfig } = require('../config');
const { ANIMAL_NAMES } = require('../constants');
const emotions = require('./emotions');
const fsmManager = require('../body/fsm/manager');
const instincts  = require('../body/fsm/instincts');

let botRef = null;
let lastSnapshot = null;
let hotLoopRunning = false;
let longTermPlan = 'Survive: get wood, craft tools, find food, stay safe at night.';
let userOverride = null;
let userOverrideTime = 0;
let lastLearningEvent = 0;
let cycleCount = 0;
let chatDebounceTimer = null;
let chatBatch = [];
let lastChatOut = 0;
let chatBusy = false;
const pendingByPlayer = new Map();
const CHAT_COOLDOWN_MS = 7000;

// ---------------------------------------------------------------------------
// MUSCLE API CONTEXT — fed to Motor Cortex on every hot-loop cycle.
// Plain action verbs only — no "STATES:" prefix that confuses the LLM.
// ---------------------------------------------------------------------------
const MUSCLE_API_CONTEXT =
  'MINE_BLOCK, MOVE_TO, EXPLORE, ATTACK, CRAFT, EAT, EQUIP, PLACE_BLOCK, JUMP, SPRINT, STOP';

const { BLOCK_CONCEPT_MAP, LOG_NAMES } = require('../constants');

// Words that appear in goal strings but are NOT block/entity names
const GOAL_FILLER = new Set([
  'by','from','for','to','with','using','in','at','on','a','an','the',
  'and','or','some','any','punching','hitting','breaking','mining','get',
  'find','gather','collect','type','types','kind','kinds','near','nearby',
  '5','10','3','2','1','multiple','several',
]);

/**
 * Extract the real target noun from a goal string.
 * "Mine oak_log by punching a tree" → "oak_log"
 * "Mine any log"                    → "log"
 * "Attack cow for food"             → "cow"
 */
function extractGoalTarget(goalStr) {
  const words = goalStr.toLowerCase().replace(/[^a-z0-9_ ]/g, '').split(/\s+/).slice(1);
  const out = [];
  for (const w of words) {
    if (GOAL_FILLER.has(w)) break;
    if (/^\d+$/.test(w)) continue;
    out.push(w);
    if (out.length === 2) break;
  }
  return out.join('_');
}

/**
 * Expand a target name to all matching block names using aliases + concept map.
 * "log" → all 11 log types. "oak_log" → all log types (any specific log = any log).
 * "iron_ore" → ["iron_ore","deepslate_iron_ore"]. "iron" → same.
 */
function expandToBlockNames(targetName) {
  if (!targetName) return [];
  // Any specific log variant → search for ALL log types (we just need wood)
  if (targetName.endsWith('log') || targetName.endsWith('stem') || targetName === 'wood') {
    return LOG_NAMES;
  }
  // Direct concept map hit
  if (BLOCK_CONCEPT_MAP[targetName]) return BLOCK_CONCEPT_MAP[targetName];
  // Partial key match (e.g. "iron_ore" contains "iron")
  for (const [key, names] of Object.entries(BLOCK_CONCEPT_MAP)) {
    if (targetName.includes(key) || key.includes(targetName)) return names;
  }
  return [targetName];
}

function shouldRespondToChat(username, message, recentChatWindow) {
  const lc = message.toLowerCase().trim();
  const botName = (botRef?.username || 'james').toLowerCase();

  if (lc.includes('james') || lc.includes(botName)) {
    return { respond: true, priority: 10, reason: 'named' };
  }

  if (/\b(follow me|come here|help me|wait up|over here)\b/i.test(lc)) {
    return { respond: true, priority: 9, reason: 'command' };
  }

  if (/\b(thanks?|thank you)\b.*\b(james|you)\b/i.test(lc) || /\b(james|you)\b.*\bthanks?\b/i.test(lc)) {
    return { respond: true, priority: 8, reason: 'thanks' };
  }

  // Someone addressing another player by name at start of message
  const firstWord = lc.split(/\s+/)[0]?.replace(/[^a-z]/g, '');
  const otherPlayers = Object.values(botRef?.players || {})
    .map((p) => p.username?.toLowerCase())
    .filter((n) => n && n !== botName && n !== username.toLowerCase());

  if (firstWord && otherPlayers.includes(firstWord) && !lc.includes('james')) {
    return { respond: false, priority: 0, reason: 'addressed other player' };
  }

  // "Guddi what block..." style — third party question
  if (lc.includes('?') && otherPlayers.some((p) => lc.startsWith(p) || lc.includes(` ${p} `)) && !lc.includes('james')) {
    return { respond: false, priority: 0, reason: 'question to someone else' };
  }

  // "Guddi what block..." from anyone — question directed at another player
  for (const p of otherPlayers) {
    if (p !== username.toLowerCase() && lc.includes(p) && lc.includes('?') && !lc.includes('james')) {
      const pIdx = lc.indexOf(p);
      const qIdx = lc.indexOf('?');
      if (pIdx >= 0 && pIdx < qIdx) {
        return { respond: false, priority: 0, reason: `question to ${p}` };
      }
    }
  }

  // Continue thread only if James was the last speaker
  const lastLine = (recentChatWindow[recentChatWindow.length - 1] || '').toLowerCase();
  if (lastLine.startsWith('<james>') && recentChatWindow.some((l) => l.includes(`<${username}>`))) {
    return { respond: true, priority: 6, reason: 'direct reply expected' };
  }

  // Short ambient reactions — skip
  if (/^(nice|cool|awesome|totally|yeah|lol|ok|okay|yep|same)\b/i.test(lc) && lc.length < 40) {
    return { respond: false, priority: 0, reason: 'ambient' };
  }

  // General chat — low chance so James isn't spamming
  return { respond: Math.random() < 0.2, priority: 2, reason: 'ambient' };
}

function countLogsInInventory(snap) {
  const inv = (snap.inventory || []).join(' ').toLowerCase();
  let count = 0;
  for (const line of snap.inventory || []) {
    const m = String(line).match(/^(\d+)x\s+(\S+)/);
    if (m && m[2].includes('log')) count += parseInt(m[1], 10);
  }
  return count;
}



function parseDeepGutJson(raw) {
  if (!raw) return null;
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
  } catch (_) {}

  let gutMatch = raw.match(/"gut"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (!gutMatch) gutMatch = raw.match(/"gut"\s*:\s*"([^"]+)/);
  const priorityMatch = raw.match(/"survival_priority"\s*:\s*"((?:[^"\\]|\\.)*)"/)
    || raw.match(/"survival_priority"\s*:\s*"([^"]+)/);

  if (gutMatch) {
    return {
      gut: gutMatch[1].replace(/\\n/g, ' ').trim(),
      verdict: raw.includes('urgent') ? 'urgent' : 'warning',
      survival_priority: priorityMatch ? priorityMatch[1].trim() : undefined,
    };
  }

  const cleaned = raw.replace(/^[\s{"]+|[\s"}+]+$/g, '').trim();
  if (cleaned.length > 10 && !cleaned.startsWith('{')) {
    return { gut: cleaned.substring(0, 200), verdict: 'on_track' };
  }
  return { gut: raw.replace(/[{}\r\n"]+/g, ' ').trim().substring(0, 200), verdict: 'on_track' };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getIdentity() {
  try { return fs.readFileSync(path.join(__dirname, '../../data/identity.txt'), 'utf8').trim(); }
  catch (_) { return 'You are James, a living Minecraft companion. Survival is your deepest instinct.'; }
}

function getMechanics() {
  try { return fs.readFileSync(path.join(__dirname, '../../data/knowledge/mechanics.txt'), 'utf8').trim(); }
  catch (_) { return ''; }
}

function buildStateBlock(snap) {
  const phys = snap.physiology ?? { pain: 0, dopamine: 50, stress: 0 };
  const inv = (snap.inventory ?? ['empty']).join(', ');
  const isDay = (snap.timeOfDay ?? 0) < 13000;
  const visibleBlocks = (snap.vision?.blocks ?? []).slice(0, 10)
    .map((b) => `${b.name}(Dist:${b.distance}m, Light:${b.light || '?'})`).join(', ') || 'nothing';
  const visibleEntities = (snap.vision?.entities ?? [])
    .sort((a, b) => {
      const getThreat = (e) => (e.type === 'player' ? 3 : (e.type === 'hostile' ? 2 : 1));
      const threatDiff = getThreat(b) - getThreat(a);
      return threatDiff !== 0 ? threatDiff : (a.distance - b.distance);
    })
    .slice(0, 12)
    .map((e) => `${e.name}(Dist:${e.distance}m${e.visible ? '' : ', occluded'})`)
    .join(', ') || 'none';
  const recentDone = executor.getRecentScripts().join(' | ') || 'just spawned';
  const hasFood = hasInventoryName(snap, n => ['apple','beef','mutton','pork','chicken','carrot','bread','berry'].some(f => n.includes(f)));
  const prop = muscles.getProprioception();
  const lastResult = require("./has/feedback").getRecentFeedback()[0];
  const muscleFb = muscles.formatMuscleFeedback(5);
  const pos = snap.position ? `[X:${Math.floor(snap.position.x)} Y:${Math.floor(snap.position.y)} Z:${Math.floor(snap.position.z)}]` : 'unknown';

  return {
    timeLabel: isDay ? 'DAY' : 'NIGHT (dangerous)',
    inv,
    visibleBlocks,
    visibleEntities,
    recentDone,
    hasFood,
    phys,
    health: snap.health,
    food: snap.food,
    biome: snap.biome ?? 'unknown',
    inWater: snap.inWater,
    hotbar: (prop.hotbar || []).join(', '),
    heldItem: prop.heldItem || 'empty',
    muscleFeedback: muscleFb,
    lastActionResult: lastResult ? `${lastResult.ok ? 'OK' : 'FAIL'}: ${lastResult.detail}` : 'none',
    emotions: emotions.getEmotionSummary(),
    position: pos
  };
}

function hasInventoryName(snapshot, matcher) {
  const lines = snapshot?.inventory || [];
  return lines.some((line) => matcher(String(line).toLowerCase()));
}

function getDroppedItemSummary(snapshot, limit = 6) {
  const drops = (snapshot?.vision?.entities || [])
    .filter((entity) => entity.kind === 'dropped_item' || entity.itemName)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit)
    .map((entity) => `${entity.name}(${entity.distance}m ${entity.direction || '?'})`);
  return drops.length ? drops.join(', ') : 'none';
}

function buildChatGrounding(snapshot) {
  const state = buildStateBlock(snapshot);

  return `
CURRENT WORLD TRUTH:
- Inventory: [${state.inv}]
- Hotbar: [${state.hotbar || 'unknown'}]
- Held item: ${state.heldItem}
- Visible dropped items: ${getDroppedItemSummary(snapshot)}
- Visible blocks: ${state.visibleBlocks}
- Visible entities: ${state.visibleEntities}
- Current/recent action: ${state.recentDone}
- Last action result: ${state.lastActionResult}
FACT RULES:
- Never claim you have, made, or are using an item unless it appears in Inventory, Hotbar, Held item, or Survival status.
- If asked what you are doing, answer from Current/recent action and Last action result.
- If you do not have a pickaxe, say you do not have one yet.`.trim();
}

function factualQuickReply(message, snapshot) {
  const lc = String(message || '').toLowerCase();
  const asksStatus = /\b(what are you doing|what r you doing|what you doing|status|inventory|what do you have|do you have|got pickaxe|have pickaxe)\b/.test(lc);
  if (!asksStatus) return null;

  const state = buildStateBlock(snapshot);

  const hasPickaxe = hasInventoryName(snapshot, (name) => name.includes('pickaxe'));
  const drops = getDroppedItemSummary(snapshot, 3);

  if (/pickaxe/.test(lc)) {
    return hasPickaxe
      ? `Yeah, I have a pickaxe now. I'm keeping the survival chain moving.`
      : `No pickaxe yet. I'm still on wood: ${state.recentDone}.`;
  }

  if (/inventory|what do you have|do you have/.test(lc)) {
    return `Right now I have: ${state.inv}. Dropped nearby: ${drops}.`;
  }

  if (!hasPickaxe && /mine|wood|log|tree|\bdoing\b/.test(lc)) {
    return `I'm working on wood right now, no pickaxe yet. Last thing: ${state.recentDone}.`;
  }

  return `Right now: ${state.recentDone}. Inventory: ${state.inv}. Nearby drops: ${drops}.`;
}

function sanitizeReplyAgainstState(reply, snapshot) {
  let clean = String(reply || '').replace(/[\r\n*]+/g, ' ').trim().substring(0, 200);
  if (!clean) return clean;


  const hasPickaxe = hasInventoryName(snapshot, (name) => name.includes('pickaxe'));
  const claimsPickaxe = /\b(i|we)\b.{0,40}\b(got|have|has|made|crafted|using|use|with)\b.{0,40}\bpickaxe\b/i.test(clean)
    || /\bpickaxe\b.{0,30}\b(ready|done|crafted|made)\b/i.test(clean);

  if (!hasPickaxe && claimsPickaxe) {
    const state = buildStateBlock(snapshot);
    clean = `No pickaxe yet; I'm still working through wood. Last thing: ${state.recentDone}.`;
  }

  return clean;
}

async function initNervousSystem(bot) {
  botRef = bot;
  await initMemory();
  await valueMemory.init();
  await knowledge.ingestAll();
  executor.init(bot);
  await mind.setSurvivalInstinct('Survive above all. Eat when hungry. Fear pain and night. Hunt, build, protect yourself.');

  // Start the Big LLM Strategic Planner (Prefrontal Cortex)
  planner.initPlanner(bot);

  fsmManager.initFSM(bot);
  instincts.initInstincts(bot);


  startHotBrainLoop();
  startDeepGutWatcher();
  console.log(chalk.green('[Nervous System] Hot brain online — Prefrontal Cortex + Motor Cortex + Deep Gut linked.'));
}

async function processSensoryInput(bot, snapshot, recentHits) {
  lastSnapshot = snapshot;
  // behavior.setVisionContext(snapshot.vision?.blocks ?? [], snapshot.vision?.entities ?? []);

  await muscleMemory.evaluate(snapshot, recentHits).catch(() => {});

  // ── Instinct layer — fires BEFORE anything else, no LLM needed ───────────
  const instinctFired = await instincts.evaluate(snapshot).catch((err) => {
    console.error(chalk.red(`[Senses] instincts.evaluate threw: ${err.message}`));
    return null;
  });
  if (instinctFired) {
    emotions.triggerEvent('took_damage', 0.05);
    return;
  }

  // ── Pain flinch via touch.js hits ────────────────────────────────────────
  if (recentHits?.length) {
    const hit = recentHits[recentHits.length - 1];
    const hitAge = Date.now() - (hit.ts || 0);
    if (hit && hitAge < 500) {
      console.log(chalk.red(`[Senses] ⚡ Recent hit detected (${hitAge}ms ago) from ${hit.attackerName} — flinching`));
      try { bot.pathfinder.stop(); } catch (_) {}
      muscles.relaxAllMuscles();
      muscles.setMuscle('sprint', true);
      muscles.setMuscle('jump', true);
      setTimeout(() => muscles.setMuscle('jump', false), 400);
      setTimeout(() => muscles.setMuscle('sprint', false), 1500);
      mind.recordExchange('gut', 'Pain! Move!', { action: 'STOP', target: 'none' }).catch(() => {});
      emotions.triggerEvent('took_damage', 0.2);

      if (Date.now() - lastLearningEvent > 20000) {
        lastLearningEvent = Date.now();
        crystallizeSimpleReflex(snapshot, 'pain').catch(() => {});
      }
    }
  }
}

/**
 * HOT LOOP: think → execute → think (no fixed 5s timer — brain stays warm)
 */
function startHotBrainLoop() {
  hotLoopRunning = true;

  (async function loop() {
    while (hotLoopRunning && botRef) {
      try {
        if (!lastSnapshot) {
          await sleep(200);
          continue;
        }

        emotions.tickDecay();
        fsmManager.updateFSM();

        await runThinkExecuteCycle(lastSnapshot);
        cycleCount++;
        await sleep(getConfig().brain.cycle_breath_ms ?? 350);
      } catch (err) {
        console.log(chalk.red(`[Hot Brain] Cycle #${cycleCount} error: ${err.message}`));
        console.log(chalk.red(`[Hot Brain] Stack: ${err.stack?.split('\n')[1]?.trim()}`));
        await sleep(1000);
      }
    }
  })();
}

async function runThinkExecuteCycle(snap) {
  const state = buildStateBlock(snap);

  // ── Hunger reflex ────────────────────────────────────────────────────────
  if (state.hasFood && snap.food <= 14) {
    console.log(chalk.green(`[Brain] 🍖 Hunger reflex — food:${snap.food}/20, eating`));
    await executor.executeScript('eat_food');
    return;
  }

  const overrideActive = userOverride && (Date.now() - userOverrideTime < 90000);
  const overrideJustArrived = overrideActive && (Date.now() - userOverrideTime < 5000);

  // ── FSM busy guard ───────────────────────────────────────────────────────
  if (fsmManager.isRunning()) {
    if (overrideJustArrived) {
       console.log(chalk.yellow(`[Brain] ⚡ User override received! Will attempt to preempt FSM.`));
       // Don't return, let the cycle evaluate the goal and preempt!
    } else {
       const active = fsmManager.getActiveState();
       console.log(chalk.gray(`[Brain] ⏳ FSM busy — "${active?.name}" (${active?.action} "${active?.target}") running for ${active ? ((Date.now() - active.startedAt) / 1000).toFixed(1) : '?'}s`));
       return;
    }
  }

  // Update Hot Location to KeyDB for external awareness
  if (snap.position) {
    await mind.updateLocation(snap.position).catch(() => {});
  }

  // ── Resolve current goal — always from planner's live queue ─────────────
  // mind.getCurrentGoal() reads KeyDB which can expire. The planner's in-memory
  // queue is always current and never stale.
  const currentGoal = overrideActive
    ? `PLAYER ASKED: ${userOverride}`
    : (planner.getCurrentGoal() || longTermPlan);

  const spatial = require('./spatial_memory');
  const recentPlacements = await new Promise(r => spatial.getRecentPlacedBlocks(3, r));
  state.spatialMemory = recentPlacements.length > 0 
    ? recentPlacements.map(p => `${p.name} at [X:${Math.floor(p.x)} Y:${Math.floor(p.y)} Z:${Math.floor(p.z)}]`).join(', ') 
    : 'none';

  console.log(chalk.white(`[Brain] 🧠 Cycle #${cycleCount} — goal: "${currentGoal.substring(0, 80)}"`));
  console.log(chalk.gray(`[Brain]   State: HP:${state.health} Food:${state.food} Time:${state.timeLabel} Biome:${state.biome}`));
  console.log(chalk.gray(`[Brain]   Pos: ${state.position} | Memory: ${state.spatialMemory}`));
  console.log(chalk.gray(`[Brain]   Entities: ${state.visibleEntities || 'none'}`));
  console.log(chalk.gray(`[Brain]   Blocks: ${state.visibleBlocks || 'nothing'}`));
  console.log(chalk.gray(`[Brain]   Inv: ${state.inv}`));
  console.log(chalk.gray(`[Brain]   Recent: ${state.recentDone}`));
  console.log(chalk.gray(`[Brain]   LastResult: ${state.lastActionResult}`));

  snap._lastActionResult = require("./has/feedback").getRecentFeedback()[0];
  
  // ── Pre-flight: Goal advancement check ───────────────────────────────────────
  const cleanGoal = currentGoal.replace(/^PLAYER ASKED:\s*/i, '').trim();
  const goalVerb = cleanGoal.split(' ')[0].toUpperCase();
  const lastAction = snap._lastActionResult;
  const scriptName = lastAction?.script || '';

  const actionMatchesGoal = lastAction?.ok && (
    ((goalVerb === 'MINE' || goalVerb === 'BREAK') && scriptName.includes('break')) ||
    (goalVerb === 'CRAFT'   && scriptName.includes('craft')) ||
    (goalVerb === 'ATTACK'  && scriptName.includes('attack')) ||
    (goalVerb === 'EAT'     && scriptName.includes('eat')) ||
    (goalVerb === 'PLACE'   && scriptName.includes('place')) ||
    ((goalVerb === 'GO' || goalVerb === 'COME' || goalVerb === 'MOVE') && scriptName.includes('move')) ||
    (goalVerb === 'EXPLORE' && scriptName.includes('explore')) ||
    (goalVerb === 'STOP' && scriptName === 'idle')
  );

  if (actionMatchesGoal) {
    console.log(chalk.green(`[Brain] ✅ Goal complete from last action: "${currentGoal}"`));
    if (overrideActive) userOverride = null;
    await planner.advanceGoal();
    return; // Stop the cycle; the planner will provide a new goal next tick
  }

  const availableScripts = executor.getAvailableScripts()
    .map(s => `- ${s.name} [${s.layer}] — ${s.description}`)
    .join('\n');

  const res = await executeGoal(currentGoal, snap, availableScripts);

  if (!res?.action) {
    console.log(chalk.red('[Brain] ✗ executeGoal returned null — skipping cycle'));
    await sleep(500);
    return;
  }

  const finalAction = res.action;
  const finalTarget = (res.target && res.target !== 'null' && res.target !== 'none') ? res.target : null;
  const isGoalCompleted = res.goal_completed;

  console.log(chalk.magentaBright(`[Brain] 💭 Thought: "${res.thought}"`));
  console.log(chalk.magentaBright(`[Brain] 🎯 Decision: ${finalAction} → "${finalTarget || 'none'}" imp:${res.importance}`));

  await mind.recordExchange('conscious', res.thought || currentGoal, { action: finalAction, target: finalTarget });

  // Store thought as inner monologue only — don't overwrite longTermPlan with a thought fragment
  // longTermPlan is now just a fallback string, planner.getCurrentGoal() is the real source

  const finalImportance = overrideJustArrived ? 10.0 : res.importance; // Guarantee preempt
  const dispatched = fsmManager.dispatchState(finalAction, finalTarget, finalImportance);

  if (dispatched) {
    console.log(chalk.green(`[Brain] ✓ Dispatched ${finalAction} to FSM`));
    emotions.reflect({ ego: 0.05, pride: 0.05 });
  } else {
    console.log(chalk.yellow(`[Brain] ✗ FSM rejected dispatch of ${finalAction}`));
  }

  const result = require("./has/feedback").getRecentFeedback()[0];
  const resultLine = result ? `${result.ok ? 'succeeded' : 'failed'}: ${result.detail}` : 'done';
  await mind.rememberMoment(`Goal: "${currentGoal}" → ${finalAction} ${finalTarget} (${resultLine})`, snap, ['action', finalAction]);
  await mind.rememberIncident(currentGoal, finalAction, finalTarget, resultLine, snap);

  if (isGoalCompleted) {
    console.log(chalk.green(`[Brain] ✅ Goal complete: "${currentGoal}" (LLM marked as completed)`));
    if (overrideActive) userOverride = null;
    await planner.advanceGoal();
  }
}

/**
 * Deep LLM watches the conscious stream in KeyDB — always knows what fast mind thinks.
 * Does NOT block the hot loop.
 */
function startDeepGutWatcher() {
  const interval = getConfig().brain.deep_gut_ms ?? 25000;

  setInterval(async () => {
    if (!lastSnapshot || !botRef) return;

    const unprocessed = await mind.getUnprocessedThoughtCount();
    if (unprocessed < 2 && cycleCount % 3 !== 0) return;

    const dialogue = await mind.getDialogue(20);
    const consciousLines = dialogue.filter((e) => e.speaker === 'conscious').slice(0, 8);
    if (!consciousLines.length) return;

    const snap = lastSnapshot;
    const state = buildStateBlock(snap);

    const prompt = `
You are James's DEEP GUT — the ancient survival voice behind his conscious mind.
You have been listening to his inner monologue. Your ONLY job is survival: fear, hunger, protection, hunting, building.

What conscious James has been thinking:
${consciousLines.map((e) => `- "${e.text}" (wanted ${e.action || '?'} ${e.target || ''})`).join('\n')}

Current state: Health ${state.health}/20, Food ${state.food}/20, Pain ${state.phys.pain}/100
Inventory: [${state.inv}]
Recent actions: ${state.recentDone}

Speak as his gut instinct. Review if he's making survival mistakes.
Output JSON only:
{
  "gut":"1-2 sentence gut wisdom/fear/urge",
  "verdict":"on_track|warning|urgent",
  "survival_priority":"one imperative survival goal",
  "fear_of":"what to avoid right now"
}`;

    const messages = [
      { role: 'system', content: "You are James's Deep Gut. You manage survival." },
      { role: 'user', content: prompt },
    ];

    const raw = await think(messages);
    if (!raw) return;

    const parsed = parseDeepGutJson(raw);
    if (!parsed) return;

    await mind.setDeepGut(parsed);
    if (parsed.survival_priority) {
      longTermPlan = parsed.survival_priority;
      await mind.setSurvivalInstinct(parsed.survival_priority);
    }
    console.log(chalk.cyan(`[Deep Gut] ${parsed.gut}`));
    await mind.markDeepProcessed();
  }, interval);
}

async function handleChatPriority(username, message, snapshot) {
  await mind.pushHotChatBuffer(`<${username}> ${message}`);
  const recentChatWindow = await mind.getHotChatBuffer(25);
  const quickReply = factualQuickReply(message, snapshot);

  if (quickReply && botRef) {
    const clean = sanitizeReplyAgainstState(quickReply, snapshot);
    botRef.chat(clean);
    await mind.pushHotChatBuffer(`<James> ${clean}`);
    await mind.recordExchange('chat', `To ${username}: ${clean}`);
    await mind.rememberConversation(username, message, clean);
    lastChatOut = Date.now();
    console.log(chalk.cyan(`[James → ${username}] ${clean}`));
    return;
  }

  const pastConversations = await mind.recallConversation(username, message, 5);
  const memoryContext = mind.formatConversationMemories(pastConversations);
  const recentWindow = await mind.getRecentChatWindow(username, 3);
  const grounding = buildChatGrounding(snapshot);

  const prompt = `
You are James, a REAL human playing Minecraft on a server with your friend ${username}. 

${grounding}

RECENT CHAT:
${recentChatWindow.join('\n')}

MEMORIES with ${username}:
${memoryContext}

Recent with ${username}: ${recentWindow || '(new)'}

Health: ${snapshot.health}/20  Food: ${snapshot.food}/20
They said: "${message}"

RULES:
- You are NOT an AI. You are a real human gamer playing Minecraft.
- Talk exactly like a Minecraft player in game chat: all lowercase, no punctuation, typos are fine, very short (1-5 words).
- Use gamer slang: 'yo', 'sup', 'sec', 'omw', 'ye', 'nah', 'brb', 'lol', 'lmao'.
- NEVER say "How can I help you?", "I am here", or offer assistance like a bot.
- Do NOT parrot their words back. Just react naturally.
- Current world truth overrides memories. Do not lie about having items you don't have.
- If they give you a command (e.g. "come here", "mine stone", "place block"), set newPlan to that goal. For spatial commands involving them, include their username ${username} (e.g. "come to ${username}", "break block beneath ${username}").

JSON: {"reply":"short message","newPlan":"optional focus"}`;

  if (chatBusy) return;
  chatBusy = true;
  try {
    const res = await think([
      { role: 'system', content: 'You are a human Minecraft player named James. Output JSON with "reply" and optionally "newPlan". Talk like a real gamer.' },
      { role: 'user', content: prompt }
    ], { json: true });

    const reply = res?.reply?.trim();

    if (res?.newPlan) {
      userOverride = res.newPlan;
      userOverrideTime = Date.now();
      longTermPlan = res.newPlan;
      console.log(chalk.yellow(`[Chat → Plan] ${res.newPlan}`));
    }

    if (reply && botRef) {
      const clean = sanitizeReplyAgainstState(reply, snapshot);
      botRef.chat(clean);
      await mind.pushHotChatBuffer(`<James> ${clean}`);

      await mind.recordExchange('chat', `To ${username}: ${clean}`);
      await mind.rememberConversation(username, message, clean);
      lastChatOut = Date.now();
      console.log(chalk.cyan(`[James → ${username}] ${clean}`));
      valueMemory.tag(`player:${username}`, 0.15, ['chat'], `They: "${message}". Me: "${clean}"`);
    }
  } finally {
    chatBusy = false;
  }
}

async function processChat(username, message, snapshot) {
  const recentChatWindow = await mind.getHotChatBuffer(25);
  const check = shouldRespondToChat(username, message, recentChatWindow);
  if (!check.respond) {
    console.log(chalk.gray(`[Chat] Skip <${username}>: ${check.reason}`));
    return null;
  }

  if (!pendingByPlayer.has(username)) {
    pendingByPlayer.set(username, { messages: [], snapshot, priority: 0, timer: null });
  }
  const p = pendingByPlayer.get(username);
  p.messages.push(message);
  p.snapshot = snapshot;
  p.priority = Math.max(p.priority, check.priority);

  if (p.timer) clearTimeout(p.timer);
  p.timer = setTimeout(() => flushPlayerChat(username), 2000);
  return null;
}

async function flushPlayerChat(username) {
  const p = pendingByPlayer.get(username);
  if (!p?.messages?.length) return;
  pendingByPlayer.delete(username);

  const named = p.priority >= 10;
  const now = Date.now();
  if (!named && now - lastChatOut < CHAT_COOLDOWN_MS) {
    console.log(chalk.gray(`[Chat] Cooldown — deferred ${username}`));
    return;
  }

  const combined = p.messages.join(' ');
  await handleChatPriority(username, combined, p.snapshot);
}

async function flushChatBatch() {
  // legacy noop
}

function startAutonomousChat() {
  const chattiness = getConfig().weights.chattiness ?? 0.7;

  setInterval(async () => {
    if (!botRef || !lastSnapshot || Math.random() > chattiness * 0.15) return;
    if (executor.isBusy()) return;

    const dialogue = await mind.getDialogue(4);
    const grounding = buildChatGrounding(lastSnapshot);
    const prompt = `James in Minecraft. One short chat line — share a feeling or what you're doing.
${grounding}
Inner thoughts: ${mind.formatDialogue(dialogue)}
Rules: current world truth overrides inner thoughts. Do not claim tools/items you do not currently have.
JSON: {"reply":"one sentence"}`;

    const res = await think([
      { role: 'system', content: 'Output ONLY JSON' },
      { role: 'user', content: prompt }
    ], { json: true }).catch(() => null);
    if (res?.reply && botRef) {
      const clean = sanitizeReplyAgainstState(res.reply, lastSnapshot);
      botRef.chat(clean);
      await mind.recordExchange('chat', clean);
      console.log(chalk.cyan(`[James says] ${clean}`));
    }
  }, 120000);
}

async function onSignificantEvent(snapshot, eventType, hits = []) {
  if (Date.now() - lastLearningEvent < 15000) return;
  lastLearningEvent = Date.now();
  await mind.rememberMoment(`Significant: ${eventType}`, snapshot, [eventType]);

  if (eventType === 'death' || eventType === 'near_death') {
    await reflectAndMutate(snapshot, hits).catch(() => {});
    await mind.setSurvivalInstinct('I died. Fear death. Eat, shelter, flee danger.');
  } else {
    await crystallizeSimpleReflex(snapshot, eventType).catch(() => {});
  }
}

module.exports = {
  initNervousSystem,
  processSensoryInput,
  processChat,
  startAutonomousChat,
  onSignificantEvent,
  setBotRef: (bot) => { botRef = bot; },
  getLongTermPlan: () => longTermPlan,
  getFullPlan: () => planner.getFullPlan(),
};

async function processDashboardCommand(cmd) {
  if (!lastSnapshot) return "I am still initializing my senses.";
  
  const prompt = `You are James in Minecraft. The user sent a command from the web dashboard: "${cmd}"
Current Goal: ${longTermPlan}
Health: ${lastSnapshot.health}/20  Food: ${lastSnapshot.food}/20

Rules:
- Output JSON: {"reply":"short acknowledgment", "newPlan":"the user command converted to a goal if it is an instruction, else null"}
- If it is just a question like "how are you", reply nicely and set newPlan to null.`;

  const res = await think([{ role: "system", content: "Output ONLY JSON." }, { role: "user", content: prompt }], { json: true });
  
  if (res?.newPlan) {
    userOverride = res.newPlan;
    userOverrideTime = Date.now();
    longTermPlan = res.newPlan;
    console.log(require("chalk").yellow(`[Dashboard] Goal Override: ${res.newPlan}`));
  }
  
  return res?.reply || "Done.";
}
module.exports.processDashboardCommand = processDashboardCommand;



