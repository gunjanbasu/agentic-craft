'use strict';

/**
 * survival_instincts.js
 *
 * Deterministic early-game survival spine.
 * This is not the bot's personality. It is the hardcoded "Minecraft instincts"
 * that keep fresh-spawn James progressing while the LLM chooses higher-level
 * flavor, social behavior, and long-range intent.
 */

const chalk = require('chalk');
const behavior = require('./behavior');
const emotions = require('./emotions');
const { LOG_NAMES } = require('../constants');

let botRef = null;
let running = false;
let lastStep = null;
let repeatedFailureCount = 0;

const PLANK_NAMES = [
  'oak_planks', 'birch_planks', 'spruce_planks', 'jungle_planks',
  'dark_oak_planks', 'acacia_planks', 'mangrove_planks', 'cherry_planks',
  'bamboo_planks', 'crimson_planks', 'warped_planks',
];

const COBBLE_NAMES = ['cobblestone', 'cobbled_deepslate', 'blackstone'];

function initSurvivalInstincts(bot) {
  botRef = bot;
  console.log(chalk.green('[Survival Spine] Early-game instincts online.'));
}

function countItems(predicate) {
  if (!botRef?.inventory) return 0;
  return botRef.inventory.items()
    .filter((item) => predicate(item.name))
    .reduce((sum, item) => sum + item.count, 0);
}

function hasItem(predicate) {
  return countItems(predicate) > 0;
}

function countLogs() {
  return countItems((name) => LOG_NAMES.includes(name) || name.endsWith('_log') || name.endsWith('_stem'));
}

function countPlanks() {
  return countItems((name) => PLANK_NAMES.includes(name));
}

function countCobble() {
  return countItems((name) => COBBLE_NAMES.includes(name));
}

function hasCraftingTableNearby() {
  if (!botRef?.entity) return false;
  try {
    const mcData = require('minecraft-data')(botRef.version);
    const table = mcData.blocksByName.crafting_table;
    if (!table) return false;
    return !!botRef.findBlock({ matching: table.id, maxDistance: 5 });
  } catch (_) {
    return false;
  }
}

function getStatus() {
  const logs = countLogs();
  const planks = countPlanks();
  const sticks = countItems((name) => name === 'stick');
  const cobble = countCobble();
  const tableItem = countItems((name) => name === 'crafting_table');
  const tableNearby = hasCraftingTableNearby();
  const woodenPickaxe = hasItem((name) => name === 'wooden_pickaxe');
  const stonePickaxe = hasItem((name) => name === 'stone_pickaxe');
  const stoneSword = hasItem((name) => name === 'stone_sword');

  return {
    logs,
    planks,
    sticks,
    cobble,
    tableItem,
    tableNearby,
    woodenPickaxe,
    stonePickaxe,
    stoneSword,
  };
}

function survivalComplete(status = getStatus()) {
  return status.stonePickaxe && status.stoneSword;
}

function scoreExploreDirection(snapshot) {
  const dirs = { north: 0, south: 0, east: 0, west: 0 };
  const blocks = snapshot?.vision?.blocks || [];

  for (const block of blocks) {
    const name = String(block.name || '').toLowerCase();
    const direction = String(block.direction || '').toLowerCase();
    let score = 1;

    if (LOG_NAMES.includes(name) || name.endsWith('_log') || name.endsWith('_stem')) score += 8;
    if (name.includes('leaves')) score += 3;
    if (name === 'water' || name.includes('kelp') || name.includes('seagrass')) score -= 5;
    if (name === 'lava') score -= 20;
    if (name === 'sand' || name === 'gravel') score -= 1;

    for (const dir of Object.keys(dirs)) {
      if (direction.includes(dir)) dirs[dir] += score;
    }
  }

  return Object.entries(dirs).sort((a, b) => b[1] - a[1])[0]?.[0] || 'north';
}

function hasVisibleDroppedItem(snapshot, predicate) {
  return (snapshot?.vision?.entities || []).some((entity) => {
    const itemName = String(entity.itemName || '').toLowerCase();
    const label = String(entity.name || '').toLowerCase();
    return entity.kind === 'dropped_item' && (predicate(itemName) || predicate(label));
  });
}

function getLastFailureBias(nextStep, snapshot) {
  const result = behavior.getLastActionResult();
  if (!result || result.ok) {
    repeatedFailureCount = 0;
    return nextStep;
  }

  const stepKey = `${nextStep.action}:${nextStep.target}`;
  if (lastStep === stepKey) repeatedFailureCount += 1;
  else repeatedFailureCount = 1;

  if (repeatedFailureCount >= 2 && /not found|no target|path|cannot dig|stuck/i.test(result.detail || '')) {
    const direction = scoreExploreDirection(snapshot);
    return {
      action: 'EXPLORE',
      target: direction,
      reason: `recover from ${nextStep.action} failure: ${result.detail}`,
      importance: 0.72,
    };
  }

  return nextStep;
}

function chooseStep(snapshot) {
  if (!botRef?.entity || behavior.isBusy()) return null;

  const status = getStatus();
  if (survivalComplete(status)) return null;

  const health = snapshot?.health ?? botRef.health ?? 20;
  if (health <= 8) return null;

  let step = null;

  if (hasVisibleDroppedItem(snapshot, (name) => LOG_NAMES.includes(name) || name.includes('_log') || name.includes('_stem'))) {
    step = { action: 'PICKUP_ITEM', target: 'log', reason: 'collect dropped wood before searching more', importance: 0.86 };
  } else if (hasVisibleDroppedItem(snapshot, (name) => name.includes('planks') || name === 'stick' || name === 'crafting_table')) {
    step = { action: 'PICKUP_ITEM', target: 'item', reason: 'collect useful dropped crafting supplies', importance: 0.82 };
  } else if (status.logs < 4 && status.planks < 12) {
    step = { action: 'MINE_BLOCK', target: 'log', reason: `need wood (${status.logs} logs)`, importance: 0.78 };
  } else if (status.planks < 12 && status.logs > 0) {
    step = { action: 'CRAFT', target: 'planks', reason: `turn ${status.logs} logs into planks`, importance: 0.76 };
  } else if (!status.tableNearby && status.tableItem <= 0 && status.planks >= 4) {
    step = { action: 'CRAFT', target: 'crafting_table', reason: 'need a crafting table', importance: 0.78 };
  } else if (!status.tableNearby && status.tableItem > 0) {
    step = { action: 'PLACE_BLOCK', target: 'crafting_table', reason: 'place crafting table for tools', importance: 0.8 };
  } else if (status.sticks < 4 && status.planks >= 2) {
    step = { action: 'CRAFT', target: 'stick', reason: 'need sticks for tools', importance: 0.75 };
  } else if (!status.woodenPickaxe && status.tableNearby && status.planks >= 3 && status.sticks >= 2) {
    step = { action: 'CRAFT', target: 'wooden_pickaxe', reason: 'need first pickaxe', importance: 0.84 };
  } else if (status.woodenPickaxe && status.cobble < 11) {
    step = { action: 'MINE_BLOCK', target: 'stone', reason: `need cobblestone (${status.cobble}/11)`, importance: 0.82 };
  } else if (status.cobble >= 3 && !status.stonePickaxe && !status.tableNearby && status.tableItem > 0) {
    step = { action: 'PLACE_BLOCK', target: 'crafting_table', reason: 'place table for stone tools', importance: 0.8 };
  } else if (status.cobble >= 3 && !status.stonePickaxe && status.tableNearby && status.sticks >= 2) {
    step = { action: 'CRAFT', target: 'stone_pickaxe', reason: 'upgrade mining tool', importance: 0.83 };
  } else if (status.cobble >= 5 && !status.stoneSword && status.tableNearby && status.sticks >= 1) {
    step = { action: 'CRAFT', target: 'stone_sword', reason: 'basic self defense', importance: 0.8 };
  }

  return step ? getLastFailureBias(step, snapshot) : null;
}

let runningStartTime = 0;

async function maybeRunSurvivalStep(snapshot) {
  if (running) {
    if (Date.now() - runningStartTime > 15000) {
      console.log(chalk.red('[Survival Spine] Timeout clearing running flag deadlock!'));
      running = false;
    } else {
      return { fired: true, running: true };
    }
  }

  const step = chooseStep(snapshot);
  if (!step) return null;

  running = true;
  runningStartTime = Date.now();
  const stepKey = `${step.action}:${step.target}`;
  lastStep = stepKey;

  console.log(chalk.greenBright(
    `[Survival Spine] ${step.action}("${step.target}") — ${step.reason}`
  ));

  try {
    await behavior.executeActionAndWait(step.action, step.target);
    const result = behavior.getLastActionResult();

    if (result?.ok) {
      repeatedFailureCount = 0;
      emotions.reflect({ pride: 0.03, curiosity: 0.01 });
    } else {
      emotions.triggerEvent('failed_action', 0.03);
    }

    return { fired: true, step, result };
  } finally {
    running = false;
  }
}

function isRunning() {
  return running;
}

module.exports = {
  initSurvivalInstincts,
  maybeRunSurvivalStep,
  getStatus,
  isRunning,
  survivalComplete,
};
