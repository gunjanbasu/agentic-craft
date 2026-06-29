/**
 * muscles.js — body execution + proprioceptive feedback to the brain.
 */
const { Vec3 } = require('vec3');
const { Movements, goals } = require('mineflayer-pathfinder');
const { GoalNear } = goals;
const chalk = require('chalk');

let botInstance = null;
let actionLocked = false;
const muscleState = {
  forward: false,
  back: false,
  left: false,
  right: false,
  jump: false,
  sprint: false,
  sneak: false,
  lastLookTarget: null,
  lastActionTs: Date.now(),
  lastPos: null,
};

const feedbackLog = [];

// ─────────────────────────────────────────────────────────────────────────────
// Sequence Recorder
// Records all setMuscle calls with relative timestamps so they can later be
// crystallized into LanceDB as a multi-step instinct sequence.
// ─────────────────────────────────────────────────────────────────────────────

let recordedSequence = [];  // accumulated steps
let isRecording      = false;
let recordingStartTs = 0;   // absolute timestamp when recording began
let lastStepTs       = 0;   // timestamp of the previous step (for delta ms)

/**
 * Begin a new recording session.
 * Clears any previously recorded steps and marks recording as active.
 */
function startRecording() {
  recordedSequence = [];
  isRecording      = true;
  recordingStartTs = Date.now();
  lastStepTs       = recordingStartTs;
  console.log('[Muscles] Sequence recording STARTED.');
}

/**
 * Stop the active recording session.
 * @returns {Array<{muscle: string, state: boolean, ms: number}>}
 *   The captured steps where `ms` is the inter-step delay relative to the
 *   PREVIOUS step (first step always has ms=0).
 *   Returns an empty array if nothing was recorded.
 */
function stopRecording() {
  isRecording = false;
  const steps = [...recordedSequence];
  recordedSequence = [];
  console.log(`[Muscles] Sequence recording STOPPED. Captured ${steps.length} step(s).`);
  return steps;
}


const VALID_CONTROLS = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'];
const ARMOR_SLOTS = ['head', 'torso', 'legs', 'feet', 'off-hand'];

function isActionLocked() { return actionLocked; }
function lockAction() { actionLocked = true; }
function unlockAction() { actionLocked = false; }

function recordFeedback(action, ok, detail) {
  const entry = { action, ok, detail, ts: Date.now() };
  feedbackLog.push(entry);
  if (feedbackLog.length > 16) feedbackLog.shift();
  const color = ok ? chalk.green : chalk.red;
  console.log(color(`[Muscles feedback] ${action}: ${detail}`));
  return entry;
}

function getMuscleFeedback(limit = 6) {
  return feedbackLog.slice(-limit);
}

function formatMuscleFeedback(limit = 5) {
  const fb = getMuscleFeedback(limit);
  if (!fb.length) return 'none yet';
  return fb.map((f) => `${f.ok ? 'OK' : 'FAIL'} ${f.action}: ${f.detail}`).join(' | ');
}

function getHotbarSummary() {
  if (!botInstance) return [];
  const slots = [];
  for (let i = 0; i < 9; i++) {
    const item = botInstance.inventory.slots[36 + i];
    slots.push(item ? `${i}:${item.count}x${item.name}` : `${i}:empty`);
  }
  return slots;
}

function attach(bot) {
  botInstance = bot;
  setInterval(() => {
    if (!bot.entity || !actionLocked) return;
    const pos = bot.entity.position;
    const last = muscleState.lastPos;
    if (last && pos.distanceTo(last) < 0.5) {
      recordFeedback('pathfind', false, 'Stuck — cancelling and jumping free');
      try { bot.pathfinder.stop(); } catch (_) {}
      unlockAction();
      bot.setControlState('jump', true);
      setTimeout(() => bot.setControlState('jump', false), 600);
    }
    muscleState.lastPos = pos.clone();
  }, 8000);
}

function setMuscle(control, state) {
  if (!botInstance || !VALID_CONTROLS.includes(control)) return false;
  botInstance.setControlState(control, state);
  if (muscleState[control] !== state) {
    muscleState[control] = state;
    muscleState.lastActionTs = Date.now();
  }

  // ── Sequence recorder hook ─────────────────────────────────────────
  if (isRecording) {
    const now = Date.now();
    const ms  = now - lastStepTs;   // delay since the previous step
    lastStepTs = now;
    recordedSequence.push({ muscle: control, state, ms });
  }

  return true;
}

function lookDirection(yaw, pitch) {
  if (!botInstance?.entity) return false;
  botInstance.look(yaw, pitch, true);
  muscleState.lastLookTarget = 'direction';
  muscleState.lastActionTs = Date.now();
  return true;
}

async function lookAtPos(rawPos) {
  if (!botInstance?.entity || !rawPos) return { ok: false, detail: 'no target' };
  const v = (typeof rawPos.floored === 'function')
    ? rawPos.offset(0, 0.5, 0)
    : new Vec3(rawPos.x, rawPos.y + 0.5, rawPos.z);
  try {
    await botInstance.lookAt(v, true);
    muscleState.lastLookTarget = 'position';
    muscleState.lastActionTs = Date.now();
    return recordFeedback('LOOK_AT', true, `Looking at ${v.x},${v.y},${v.z}`);
  } catch (e) {
    return recordFeedback('LOOK_AT', false, e.message);
  }
}

async function lookAtEntity(entity) {
  if (!entity?.position) return { ok: false, detail: 'entity not found' };
  return lookAtPos(entity.position.offset(0, entity.height ? entity.height * 0.5 : 1, 0));
}

function relaxAllMuscles() {
  if (!botInstance) return;
  botInstance.clearControlStates();
  for (const c of VALID_CONTROLS) muscleState[c] = false;
  muscleState.lastActionTs = Date.now();
}

async function moveDirection(direction, durationMs = 800) {
  if (!botInstance) return recordFeedback('MOVE', false, 'no bot');
  const map = { forward: 'forward', back: 'back', left: 'left', right: 'right' };
  const control = map[(direction || '').toLowerCase()];
  if (!control) return recordFeedback('MOVE', false, `unknown direction ${direction}`);

  setMuscle(control, true);
  await new Promise((r) => setTimeout(r, durationMs));
  setMuscle(control, false);
  return recordFeedback('MOVE', true, `${direction} for ${durationMs}ms`);
}

function getProprioception() {
  const now = Date.now();
  const isMoving = muscleState.forward || muscleState.back || muscleState.left || muscleState.right;
  return {
    state: { ...muscleState },
    isMoving,
    actionLocked,
    timeSinceLastActionMs: now - muscleState.lastActionTs,
    hotbar: getHotbarSummary(),
    heldItem: botInstance?.heldItem?.name || 'empty',
    feedback: getMuscleFeedback(4),
  };
}

async function pathfindToBlock(rawPos) {
  if (!botInstance?.pathfinder || !rawPos) return recordFeedback('MOVE_TO', false, 'no pathfinder');
  if (actionLocked) return recordFeedback('MOVE_TO', false, 'busy');

  const v = (typeof rawPos.floored === 'function')
    ? rawPos
    : new Vec3(Math.floor(rawPos.x), Math.floor(rawPos.y), Math.floor(rawPos.z));

  const defaultMove = new Movements(botInstance);
  defaultMove.allowFreeClear = true;
  defaultMove.canDig = true;
  botInstance.pathfinder.setMovements(defaultMove);

  lockAction();
  const timeout = setTimeout(() => {
    try { botInstance.pathfinder.stop(); } catch (_) {}
    unlockAction();
  }, 10000);

  try {
    await botInstance.pathfinder.goto(new GoalNear(v.x, v.y, v.z, 3));
    muscleState.lastActionTs = Date.now();
    return recordFeedback('MOVE_TO', true, `Reached ${v.x},${v.y},${v.z}`);
  } catch (e) {
    return recordFeedback('MOVE_TO', false, e.message);
  } finally {
    clearTimeout(timeout);
    unlockAction();
  }
}

async function mineBlockAt(rawPos) {
  if (!botInstance || !rawPos) return recordFeedback('MINE_BLOCK', false, 'no target');
  if (actionLocked) return recordFeedback('MINE_BLOCK', false, 'busy');

  const vec3pos = new Vec3(Math.floor(rawPos.x), Math.floor(rawPos.y), Math.floor(rawPos.z));
  lockAction();

  try {
    let block = botInstance.blockAt(vec3pos);
    if (!block || block.name === 'air' || block.name === 'cave_air') {
      return recordFeedback('MINE_BLOCK', false, 'no solid block');
    }

    const distance = botInstance.entity.position.distanceTo(vec3pos);
    if (distance > 4) {
      unlockAction();
      const pathResult = await pathfindToBlock(vec3pos);
      if (!pathResult.ok) return pathResult;
      lockAction();
    }

    block = botInstance.blockAt(vec3pos);
    if (!block || block.name === 'air') return recordFeedback('MINE_BLOCK', false, 'block gone');
    if (!botInstance.canDigBlock(block)) return recordFeedback('MINE_BLOCK', false, `cannot dig ${block.name}`);

    // Equip the best tool if we have it, or fail if it requires a tool we don't have
    if (block.harvestTools) {
      const validTools = botInstance.inventory.items().filter(i => block.harvestTools[i.type]);
      if (validTools.length > 0) {
        // Simple heuristic: just equip the first valid tool we find (could be optimized for speed later)
        await botInstance.equip(validTools[0], 'hand');
      } else if (Object.keys(block.harvestTools).length > 0) {
        // Block requires a tool, but we don't have one!
        return recordFeedback('MINE_BLOCK', false, `need proper tool to harvest ${block.name}`);
      }
    }

    await botInstance.lookAt(block.position.offset(0.5, 0.5, 0.5), true);
    await botInstance.dig(block);
    muscleState.lastActionTs = Date.now();
    return recordFeedback('MINE_BLOCK', true, `Mined ${block.name}`);
  } catch (e) {
    return recordFeedback('MINE_BLOCK', false, e.message);
  } finally {
    unlockAction();
  }
}

async function placeBlock(itemName) {
  if (!botInstance) return recordFeedback('PLACE_BLOCK', false, 'no bot');
  if (actionLocked) return recordFeedback('PLACE_BLOCK', false, 'busy');

  lockAction();
  try {
    const item = botInstance.inventory.items().find((i) => i.name.includes(itemName));
    if (!item) return recordFeedback('PLACE_BLOCK', false, `${itemName} not in inventory`);

    await botInstance.equip(item, 'hand');
    const botPos = botInstance.entity.position.floored();
    const offsets = [[1, -1, 0], [-1, -1, 0], [0, -1, 1], [0, -1, -1], [0, -1, 0]];

    for (const [dx, dy, dz] of offsets) {
      const ref = botInstance.blockAt(botPos.offset(dx, dy, dz));
      if (!ref || ref.name === 'air' || ref.name === 'water') continue;
      const above = botInstance.blockAt(ref.position.offset(0, 1, 0));
      if (above && (above.name === 'air' || above.name === 'cave_air')) {
        await botInstance.lookAt(ref.position.offset(0.5, 1, 0.5), true);
        await botInstance.placeBlock(ref, new Vec3(0, 1, 0));
        muscleState.lastActionTs = Date.now();
        return recordFeedback('PLACE_BLOCK', true, `Placed ${item.name}`);
      }
    }
    return recordFeedback('PLACE_BLOCK', false, 'no valid placement spot');
  } catch (e) {
    return recordFeedback('PLACE_BLOCK', false, e.message);
  } finally {
    unlockAction();
  }
}

async function equipItem(itemName, destination = 'hand') {
  if (!botInstance) return recordFeedback('EQUIP', false, 'no bot');
  const item = botInstance.inventory.items().find((i) => i.name.includes(itemName));
  if (!item) return recordFeedback('EQUIP', false, `${itemName} not found`);
  const dest = ARMOR_SLOTS.includes(destination) ? destination : 'hand';
  try {
    await botInstance.equip(item, dest);
    return recordFeedback('EQUIP', true, `Equipped ${item.name} to ${dest}`);
  } catch (e) {
    return recordFeedback('EQUIP', false, e.message);
  }
}

async function tossItem(itemName, count = 1) {
  if (!botInstance) return recordFeedback('THROW_ITEM', false, 'no bot');
  const item = botInstance.inventory.items().find((i) => i.name.includes(itemName));
  if (!item) return recordFeedback('THROW_ITEM', false, `${itemName} not found`);
  try {
    await botInstance.equip(item, 'hand');
    await botInstance.toss(item.type, item.metadata, Math.min(count, item.count));
    return recordFeedback('THROW_ITEM', true, `Threw ${Math.min(count, item.count)}x ${item.name}`);
  } catch (e) {
    return recordFeedback('THROW_ITEM', false, e.message);
  }
}

async function dropItem(itemName, count = null) {
  return tossItem(itemName, count || 1);
}

function setHotbarSlot(slot) {
  if (!botInstance) return recordFeedback('SET_HOTBAR', false, 'no bot');
  const s = parseInt(slot, 10);
  if (isNaN(s) || s < 0 || s > 8) return recordFeedback('SET_HOTBAR', false, 'slot must be 0-8');
  botInstance.setQuickBarSlot(s);
  const item = botInstance.heldItem;
  return recordFeedback('SET_HOTBAR', true, `Hotbar slot ${s}: ${item ? item.name : 'empty'}`);
}

function scrollHotbar(direction = 'next') {
  if (!botInstance) return recordFeedback('SCROLL_HOTBAR', false, 'no bot');
  const current = botInstance.quickBarSlot;
  const next = direction === 'prev'
    ? (current - 1 + 9) % 9
    : (current + 1) % 9;
  botInstance.setQuickBarSlot(next);
  const item = botInstance.heldItem;
  return recordFeedback('SCROLL_HOTBAR', true, `Slot ${next}: ${item ? item.name : 'empty'}`);
}

async function swapToItem(itemName) {
  const items = botInstance.inventory.items().filter((i) => i.name.includes(itemName));
  if (!items.length) return recordFeedback('SWAP_HOTBAR', false, `${itemName} not in inventory`);
  const item = items[0];
  const hotbarStart = 36;
  for (let i = 0; i < 9; i++) {
    const slotItem = botInstance.inventory.slots[hotbarStart + i];
    if (slotItem && slotItem.name === item.name) {
      botInstance.setQuickBarSlot(i);
      return recordFeedback('SWAP_HOTBAR', true, `Swapped to slot ${i}: ${item.name}`);
    }
  }
  try {
    await botInstance.equip(item, 'hand');
    return recordFeedback('SWAP_HOTBAR', true, `Equipped ${item.name} to hand`);
  } catch (e) {
    return recordFeedback('SWAP_HOTBAR', false, e.message);
  }
}

async function activateItem() {
  if (!botInstance) return recordFeedback('USE_ITEM', false, 'no bot');
  try {
    await botInstance.activateItem();
    const held = botInstance.heldItem?.name || 'hand';
    return recordFeedback('USE_ITEM', true, `Used ${held}`);
  } catch (e) {
    return recordFeedback('USE_ITEM', false, e.message);
  }
}

function sneak(isSneaking) {
  if (!botInstance) return recordFeedback('SNEAK', false, 'no bot');
  botInstance.setControlState('sneak', isSneaking);
  muscleState.sneak = isSneaking;
  return recordFeedback('SNEAK', true, isSneaking ? 'sneaking' : 'standing');
}

function sprint(on = true) {
  if (!botInstance) return recordFeedback('SPRINT', false, 'no bot');
  setMuscle('sprint', on);
  return recordFeedback('SPRINT', true, on ? 'sprinting' : 'walking');
}

function jump() {
  if (!botInstance) return recordFeedback('JUMP', false, 'no bot');
  botInstance.setControlState('jump', true);
  muscleState.jump = true;
  setTimeout(() => {
    if (botInstance) botInstance.setControlState('jump', false);
    muscleState.jump = false;
  }, 500);
  return recordFeedback('JUMP', true, 'jumped');
}

module.exports = {
  VALID_CONTROLS,
  ARMOR_SLOTS,
  attach,
  isActionLocked,
  setMuscle,
  lookDirection,
  lookAtPos,
  lookAtEntity,
  moveDirection,
  mineBlockAt,
  pathfindToBlock,
  placeBlock,
  relaxAllMuscles,
  getProprioception,
  getMuscleFeedback,
  formatMuscleFeedback,
  getHotbarSummary,
  sneak,
  sprint,
  jump,
  setHotbarSlot,
  scrollHotbar,
  swapToItem,
  equipItem,
  tossItem,
  dropItem,
  activateItem,
  // Sequence recorder
  startRecording,
  stopRecording,
};
