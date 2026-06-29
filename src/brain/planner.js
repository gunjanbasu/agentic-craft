'use strict';

/**
 * planner.js — Strategic Goal Queue (Prefrontal Cortex)
 *
 * Runs on a slow loop every 20s. Outputs 3-5 concrete goals for the Motor
 * Cortex to execute one at a time.
 *
 * Key fixes over prior version:
 *  - buildPlannerState reads live botRef correctly (no undefined fields)
 *  - DEFAULT_GOALS are tech-tree aware, not just "explore"
 *  - Goals auto-advance on timeout so the bot never gets stuck on one forever
 *  - injectUrgentGoal for player commands / emergencies
 */

const chalk  = require('chalk');
const { think, parseJsonSafe }   = require('./llm');

const { setShortTerm }           = require('./memory');
const { recordExchange }         = require('./mind');
const axios  = require('axios');
const fs   = require('fs');
const path = require('path');
const { LOG_NAMES } = require('../constants');

// ── State ────────────────────────────────────────────────────────────────────
let botRef          = null;
let goalQueue       = [];
let lastCompleted   = null;
let plannerInterval = null;
let goalStartedAt   = Date.now();   // when the current top goal was set
let plannerRunning  = false;

const GOAL_QUEUE_KEY  = 'james:goal_queue';
const CURRENT_GOAL_KEY = 'james:current_goal';
const TTL = 180; // seconds KeyDB TTL

// Max time to spend on a single goal before auto-advancing (prevents getting stuck)
const GOAL_TIMEOUT_MS = 90_000; // 90 seconds

const PLANK_NAMES = [
  'oak_planks', 'birch_planks', 'spruce_planks', 'jungle_planks',
  'dark_oak_planks', 'acacia_planks', 'mangrove_planks', 'cherry_planks',
  'bamboo_planks', 'crimson_planks', 'warped_planks',
];

// ── Tech-tree-aware default goals ────────────────────────────────────────────
// These run before the first LLM reply comes back. They represent the very
// first actions a new player needs to take. The planner LLM will replace them.
const DEFAULT_GOALS = [
  'Mine log',
  'Craft planks',
  'Craft crafting_table',
  'Craft wooden_pickaxe',
  'Mine stone',
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function inv() {
  if (!botRef) return 'empty';
  try {
    const items = botRef.inventory.items().map(i => `${i.count}x ${i.name}`);
    return items.length ? items.join(', ') : 'empty';
  } catch (_) { return 'empty'; }
}

function nearbyEntities() {
  if (!botRef?.entity) return 'none';
  try {
    return Object.values(botRef.entities)
      .filter(e => e.name && e.position && botRef.entity.position.distanceTo(e.position) < 30)
      .slice(0, 8)
      .map(e => `${e.name}(${botRef.entity.position.distanceTo(e.position).toFixed(1)}m)`)
      .join(', ') || 'none';
  } catch (_) { return 'none'; }
}

function hasItem(substring) {
  if (!botRef) return false;
  try { return botRef.inventory.items().some(i => i.name.includes(substring)); }
  catch (_) { return false; }
}

/**
 * Derive the current tech-tree stage from inventory — gives the LLM
 * a concrete starting point so it doesn't suggest useless goals.
 */
function detectProgressStage() {
  if (!botRef) return 'unknown';
  if (hasItem('diamond_sword') || hasItem('diamond_pickaxe')) return 'diamond_tier';
  if (hasItem('iron_sword') || hasItem('iron_pickaxe')) return 'iron_tier';
  if (hasItem('stone_sword') || hasItem('stone_pickaxe')) return 'stone_tier';
  if (hasItem('wooden_pickaxe') || hasItem('wooden_sword')) return 'wooden_tools';
  if (hasItem('crafting_table')) return 'has_crafting_table';
  if (PLANK_NAMES.some((name) => hasItem(name))) return 'has_planks';
  if (LOG_NAMES.some((name) => hasItem(name)) || hasItem('_log') || hasItem('_stem')) return 'has_wood';
  return 'fresh_spawn';
}

function buildPlannerState() {
  const health    = botRef?.health?.toFixed(1) ?? '?';
  const food      = botRef?.food?.toFixed(1) ?? '?';
  const timeOfDay = botRef?.time?.timeOfDay ?? 0;
  const isDay     = timeOfDay < 13000;
  const inventory = inv();
  const entities  = nearbyEntities();
  const stage     = detectProgressStage();
  const timeLabel = isDay ? 'DAY' : 'NIGHT (dangerous — avoid going outside)';

  return { health, food, timeLabel, inventory, entities, stage };
}

function parsePlannerResponse(raw) {
  if (!raw) return null;

  // Try full JSON object first
  const match = raw.match(/\{[\s\S]*?\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]);
      if (parsed.goals && Array.isArray(parsed.goals) && parsed.goals.length > 0) return parsed;
    } catch (_) {}
  }

  // Try bare array
  const arrMatch = raw.match(/\[[\s\S]*?\]/);
  if (arrMatch) {
    try {
      const arr = JSON.parse(arrMatch[0]);
      if (Array.isArray(arr) && arr.every(g => typeof g === 'string')) {
        return { goals: arr };
      }
    } catch (_) {}
  }

  // Grab quoted strings as last resort
  const quoted = [...raw.matchAll(/"([^"]{5,120})"/g)].map(m => m[1]).filter(g => !g.includes(':'));
  if (quoted.length >= 1) return { goals: quoted.slice(0, 5) };

  return null;
}

async function persistQueue() {
  const top = goalQueue[0] || null;
  await setShortTerm(GOAL_QUEUE_KEY, goalQueue, TTL).catch(() => {});
  await setShortTerm(CURRENT_GOAL_KEY, top ? { goal: top, ts: Date.now() } : null, TTL).catch(() => {});
}

// ── Core planning tick ────────────────────────────────────────────────────────

async function runPlanningTick() {
  if (!botRef) return;

  const state = buildPlannerState();

  // Auto-advance if goal is taking too long
  if (goalQueue.length > 0 && Date.now() - goalStartedAt > GOAL_TIMEOUT_MS) {
    console.log(chalk.yellow(`[Planner] ⏱ Timeout: "${goalQueue[0]}" — advancing`));
    await advanceGoal();
  }

  console.log(chalk.cyan(`[Planner] 🧠 Replanning... stage=${state.stage} HP=${state.health} food=${state.food}`));

  const systemPrompt = `You are James's Strategic Planner (Prefrontal Cortex) in Minecraft.
Analyze his current state and environment.
Formulate exactly 3 short, concrete goals for him to execute sequentially.
- Goals must be short strings (e.g. "Mine wood", "Craft pickaxe", "Explore for stone", "Escape this hole").
- If he is trapped in a bedrock cage or a hole, the highest priority goal must be to escape (e.g., using "escape_hole" or building out).
- DO NOT suggest crafting items he already has in his inventory.
- Return ONLY a JSON object: {"goals":["goal1","goal2","goal3"]}`;

  const prompt = `Stage: ${state.stage}
HP: ${state.health}/20 | Food: ${state.food}/20 | Time: ${state.timeLabel}
Inventory: ${state.inventory}
Visible Entities: ${state.entities}
Last done: ${lastCompleted ?? 'none'}`;

  let goals = null;
  try {
    const parsed = await think([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: prompt }
    ], { json: true, temperature: 0.35 });
    
    if (parsed && Array.isArray(parsed.goals)) {
      goals = parsed.goals;
    } else if (parsed && parsed.goals && Array.isArray(parsed.goals.goals)) {
       goals = parsed.goals.goals; // Just in case of weird nesting
    }
  } catch (err) {
    console.error(chalk.red(`[Planner] LLM Error: ${err.message}`));
  }

  if (!goals?.length) {
    console.log(chalk.gray('[Planner] Fast LLM gave no goals — keeping queue.'));
    if (goalQueue.length === 0) _seedDefaultGoals(state.stage);
    return;
  }

  goalQueue = goals.filter(g => typeof g === 'string' && g.trim().length > 2).slice(0, 5);
  goalStartedAt = Date.now();
  await persistQueue();

  console.log(chalk.cyanBright(`[Planner] ✓ Queue (${goalQueue.length}):`));
  goalQueue.forEach((g, i) => console.log(chalk.cyan(`  ${i + 1}. ${g}`)));
}

/**
 * Seed sensible defaults based on detected progress stage.
 * Called when the LLM fails and the queue is empty.
 */
function _seedDefaultGoals(stage) {
  const seeds = {
    fresh_spawn:        ['Mine log', 'Craft planks', 'Craft crafting_table', 'Craft wooden_pickaxe'],
    has_wood:           ['Craft planks', 'Craft crafting_table', 'Craft wooden_pickaxe', 'Mine stone'],
    has_planks:         ['Craft crafting_table', 'Craft wooden_pickaxe', 'Mine stone', 'Craft stone_pickaxe'],
    has_crafting_table: ['Craft wooden_pickaxe', 'Mine stone', 'Craft stone_pickaxe', 'Craft stone_sword'],
    wooden_tools:       ['Mine stone', 'Craft stone_pickaxe', 'Craft stone_sword', 'Attack cow'],
    stone_tier:         ['Mine iron_ore', 'Craft furnace', 'Craft iron_pickaxe', 'Craft iron_sword'],
    iron_tier:          ['Explore to find a cave', 'Mine diamond_ore', 'Craft diamond_sword', 'Craft diamond_pickaxe'],
    diamond_tier:       ['Explore Nether for blaze_rod', 'Craft eyes_of_ender', 'Follow Eye of Ender to stronghold'],
  };
  goalQueue = seeds[stage] ?? DEFAULT_GOALS;
  goalStartedAt = Date.now();
  console.log(chalk.cyan(`[Planner] Seeded default goals for stage "${stage}":`));
  goalQueue.forEach((g, i) => console.log(chalk.cyan(`  ${i + 1}. ${g}`)));
  persistQueue().catch(() => {});
}

// ── Public API ────────────────────────────────────────────────────────────────

function initPlanner(bot, intervalMs = 20000) {
  if (plannerRunning) return;
  botRef = bot;
  plannerRunning = true;

  // Seed immediately based on current stage (before LLM fires)
  const stage = detectProgressStage();
  _seedDefaultGoals(stage);

  console.log(chalk.cyanBright(`[Planner] Prefrontal Cortex online — replanning every ${intervalMs / 1000}s`));

  plannerInterval = setInterval(async () => {
    try { await runPlanningTick(); }
    catch (err) { console.error(chalk.red(`[Planner] Tick error: ${err.message}`)); }
  }, intervalMs);
}

function getCurrentGoal() {
  return goalQueue[0] ?? null;
}

async function advanceGoal() {
  const done = goalQueue.shift();
  if (done) {
    lastCompleted = done;
    goalStartedAt = Date.now();
    console.log(chalk.green(`[Planner] ✓ Goal done: "${done}"`));
    console.log(chalk.cyan(`[Planner] Next: "${goalQueue[0] ?? '(queue empty — replanning soon)'}"`));
  }
  // If queue is now empty, immediately seed from stage
  if (goalQueue.length === 0) {
    const stage = detectProgressStage();
    _seedDefaultGoals(stage);
  }
  await persistQueue();
  return done ?? null;
}

function getFullPlan() { return [...goalQueue]; }

async function injectUrgentGoal(goal) {
  if (!goal) return;
  goalQueue.unshift(goal);
  goalStartedAt = Date.now();
  console.log(chalk.redBright(`[Planner] ⚡ Urgent: "${goal}"`));
  await persistQueue();
}

function stopPlanner() {
  if (plannerInterval) { clearInterval(plannerInterval); plannerInterval = null; }
  plannerRunning = false;
}

module.exports = {
  initPlanner,
  getCurrentGoal,
  advanceGoal,
  getFullPlan,
  injectUrgentGoal,
  stopPlanner,
  GOAL_QUEUE_KEY,
  CURRENT_GOAL_KEY,
};
