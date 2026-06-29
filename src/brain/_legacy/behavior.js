/**
 * behavior.js
 * LLM Action Dispatcher — queues actions, resolves targets from vision, routes to muscles.
 */
const { goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');
const chalk = require('chalk');
const muscles = require('../body/muscles');
const { FOOD_NAMES, ANIMAL_NAMES, HOSTILE_NAMES, LOG_NAMES, BLOCK_CONCEPT_MAP } = require('../constants');

let botRef = null;
let behaviorActive = false;
let behaviorLog = [];
let actionQueue = [];
let lastVisionBlocks = [];
let lastVisionEntities = [];
let lastDigBlockName = null;

// BLOCK_ALIASES — maps shorthand/concept names to lists of real block names.
// When the LLM or planner says "log", "wood", or "tree" we search for ALL variants.
const BLOCK_ALIASES = {
  // Wood / logs — every type in the game
  log:       LOG_NAMES,
  logs:      LOG_NAMES,
  wood:      LOG_NAMES,
  tree:      LOG_NAMES,
  oak_log:   ['oak_log'],
  birch_log: ['birch_log'],
  spruce_log:['spruce_log'],
  jungle_log:['jungle_log'],
  dark_oak_log: ['dark_oak_log'],
  acacia_log:['acacia_log'],
  mangrove_log: ['mangrove_log'],
  cherry_log:['cherry_log'],
  // Stone variants
  stone:     ['stone', 'cobblestone', 'deepslate', 'cobbled_deepslate', 'blackstone'],
  cobblestone:['cobblestone'],
  // Ores
  iron_ore:  ['iron_ore', 'deepslate_iron_ore'],
  coal_ore:  ['coal_ore', 'deepslate_coal_ore'],
  diamond_ore: ['diamond_ore', 'deepslate_diamond_ore'],
  gold_ore:  ['gold_ore', 'deepslate_gold_ore'],
  ore:       BLOCK_CONCEPT_MAP.ore,
  // Tools (for crafting target expansion)
  pickaxe:   ['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe'],
  sword:     ['wooden_sword', 'stone_sword', 'iron_sword', 'diamond_sword'],
  axe:       ['wooden_axe', 'stone_axe', 'iron_axe', 'diamond_axe'],
  crafting_table: ['crafting_table'],
};

const LOG_TO_PLANKS = {
  oak_log: 'oak_planks',
  stripped_oak_log: 'oak_planks',
  oak_wood: 'oak_planks',
  birch_log: 'birch_planks',
  stripped_birch_log: 'birch_planks',
  birch_wood: 'birch_planks',
  spruce_log: 'spruce_planks',
  stripped_spruce_log: 'spruce_planks',
  spruce_wood: 'spruce_planks',
  jungle_log: 'jungle_planks',
  stripped_jungle_log: 'jungle_planks',
  jungle_wood: 'jungle_planks',
  dark_oak_log: 'dark_oak_planks',
  stripped_dark_oak_log: 'dark_oak_planks',
  dark_oak_wood: 'dark_oak_planks',
  acacia_log: 'acacia_planks',
  stripped_acacia_log: 'acacia_planks',
  acacia_wood: 'acacia_planks',
  mangrove_log: 'mangrove_planks',
  stripped_mangrove_log: 'mangrove_planks',
  mangrove_wood: 'mangrove_planks',
  cherry_log: 'cherry_planks',
  stripped_cherry_log: 'cherry_planks',
  cherry_wood: 'cherry_planks',
  bamboo_block: 'bamboo_planks',
  stripped_bamboo_block: 'bamboo_planks',
  crimson_stem: 'crimson_planks',
  stripped_crimson_stem: 'crimson_planks',
  warped_stem: 'warped_planks',
  stripped_warped_stem: 'warped_planks',
};

const PLANK_NAMES = Object.values(LOG_TO_PLANKS);
const COBBLE_NAMES = ['cobblestone', 'cobbled_deepslate', 'blackstone'];

let lastActionResult = null;
let failureLog = [];

const AVAILABLE_ACTIONS = [
  'MINE_BLOCK', 'MOVE_TO', 'EXPLORE', 'PLACE_BLOCK', 'ATTACK', 'CRAFT', 'EAT',
  'EQUIP', 'EQUIP_ARMOR', 'PICKUP_ITEM', 'COLLECT_ITEM', 'THROW_ITEM', 'DROP_ITEM', 'SET_HOTBAR',
  'SCROLL_HOTBAR', 'SWAP_HOTBAR', 'LOOK_AT', 'USE_ITEM',
  'SNEAK', 'SPRINT', 'JUMP', 'MOVE', 'STOP',
].join(', ');

function getLastActionResult() {
  return lastActionResult;
}

function setActionResult(ok, detail) {
  lastActionResult = { ok, detail, ts: Date.now() };
}

function recordFailure(action, target, detail) {
  failureLog.push({
    action: (action || '').toUpperCase(),
    target: sanitizeTarget(target),
    detail,
    ts: Date.now(),
  });
  if (failureLog.length > 12) failureLog.shift();
}

function getFailureSummary() {
  const recent = failureLog.filter((f) => Date.now() - f.ts < 90000);
  const notFound = recent.filter((f) => f.detail?.includes('not found')).length;
  const sameTarget = recent.length >= 2 &&
    recent.slice(-3).every((f) => f.target === recent[recent.length - 1].target);
  const dirs = ['north', 'south', 'east', 'west'];
  return {
    stuck: notFound >= 2 || (sameTarget && recent.length >= 2),
    hint: recent.slice(-4).map((f) => `${f.action} ${f.target}: ${f.detail}`).join(' | ') || 'none',
    suggestDirection: dirs[Math.floor(Math.random() * dirs.length)],
  };
}

function clearFailureLog() {
  failureLog = [];
}

function getVisibleAnimals() {
  return (lastVisionEntities || [])
    .filter((e) => ANIMAL_NAMES.some((a) => (e.name || '').toLowerCase().includes(a)))
    .map((e) => `${e.name}(${e.distance}m)`);
}

async function explore(direction = 'north') {
  if (!botRef?.entity) return { ok: false, detail: 'no bot' };
  const dirs = ['north', 'south', 'east', 'west'];
  const pick = dirs.includes(direction) ? direction : dirs[Math.floor(Math.random() * dirs.length)];
  const angles = { north: Math.PI, south: 0, east: -Math.PI / 2, west: Math.PI / 2 };
  const yaw = angles[pick];
  const pos = botRef.entity.position;
  const dist = 22 + Math.floor(Math.random() * 18);
  const target = new Vec3(
    Math.floor(pos.x + Math.sin(-yaw) * dist),
    Math.floor(pos.y),
    Math.floor(pos.z + Math.cos(-yaw) * dist)
  );
  logAct(`Exploring ${pick} (~${dist}m)`);
  const result = await muscles.pathfindToBlock(target);
  if (!result.ok) {
    await muscles.moveDirection('forward', 1500);
    muscles.sprint(true);
    await sleep(1200);
    muscles.sprint(false);
    return { ok: true, detail: `walked ${pick}` };
  }
  return result;
}

function init(bot) {
  botRef = bot;
  bot.on('diggingStarted', (block) => {
    if (block && block.name) lastDigBlockName = block.name;
  });
  console.log(chalk.green('[Behavior] Action engine online.'));
}

function setVisionContext(blocks, entities) {
  lastVisionBlocks = blocks || [];
  lastVisionEntities = entities || [];
}

function getBehaviorLog() {
  return behaviorLog.slice(-6);
}

function isBusy() {
  return behaviorActive || actionQueue.length > 0 || muscles.isActionLocked();
}

function logAct(msg) {
  behaviorLog.push(msg);
  if (behaviorLog.length > 20) behaviorLog.shift();
  console.log(chalk.yellow(`[James] ${msg}`));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function hasFoodInInventory() {
  if (!botRef) return false;
  return botRef.inventory.items().some((i) => FOOD_NAMES.some((n) => i.name.includes(n)));
}

function sanitizeTarget(raw) {
  if (!raw || raw === 'none') return '';
  let s = String(raw).toLowerCase().trim();
  s = s.replace(/\([\d.]+m\)/gi, '');
  s = s.replace(/\([^)]*\)/g, '');
  s = s.replace(/\s+/g, '_').replace(/[^a-z0-9_:]/g, '');
  return s.replace(/_+/g, '_').replace(/^_|_$/g, '');
}

function isLivingEntity(ent) {
  if (!ent?.position) return false;
  if (ent.type === 'object') return false;
  const n = (ent.name || '').toLowerCase();
  if (n === 'item' || n === 'experience_orb' || n === 'arrow' || n === 'boat' || n === 'minecart') return false;
  return ent.type === 'mob' || ent.type === 'player' || !!ent.username;
}

function getDroppedItem(entity) {
  if (!entity || typeof entity.getDroppedItem !== 'function') return null;
  try { return entity.getDroppedItem(); }
  catch (_) { return null; }
}

function isDroppedItemEntity(entity) {
  return !!getDroppedItem(entity);
}

function findNearestDroppedItem(targetName = '') {
  if (!botRef?.entity) return null;
  const names = expandTargetNames(targetName || '');
  const wantsAny = !names.length || names.includes('item') || names.includes('drop') || names.includes('drops');
  const pos = botRef.entity.position;

  return Object.values(botRef.entities)
    .map((entity) => ({ entity, item: getDroppedItem(entity) }))
    .filter(({ entity, item }) => entity?.position && item)
    .filter(({ entity }) => entity.position.distanceTo(pos) < 24)
    .filter(({ item }) => wantsAny || names.some((name) => item.name.includes(name) || name.includes(item.name)))
    .sort((a, b) => a.entity.position.distanceTo(pos) - b.entity.position.distanceTo(pos))[0] || null;
}

async function pickupDroppedItem(targetName = '') {
  if (!botRef?.entity) return { ok: false, detail: 'no bot' };

  const found = findNearestDroppedItem(targetName);
  if (!found) return { ok: false, detail: `dropped item ${targetName || 'any'} not found` };

  const before = botRef.inventory.items().reduce((sum, item) => sum + item.count, 0);
  const itemLabel = `${found.item.count}x ${found.item.name}`;
  logAct(`Collecting dropped ${itemLabel}`);

  const moveResult = await muscles.pathfindToBlock(found.entity.position);
  if (!moveResult.ok) return moveResult;

  await sleep(700);
  const after = botRef.inventory.items().reduce((sum, item) => sum + item.count, 0);
  if (after > before) return { ok: true, detail: `picked up ${itemLabel}` };

  const stillThere = botRef.entities[found.entity.id];
  if (!stillThere) return { ok: true, detail: `collected ${itemLabel}` };
  return { ok: false, detail: `could not pick up ${itemLabel}` };
}

function findNearestAnimal() {
  if (!botRef?.entity) return null;
  const pos = botRef.entity.position;
  const animals = Object.values(botRef.entities)
    .filter(isLivingEntity)
    .filter((e) => ANIMAL_NAMES.some((a) => (e.name || '').toLowerCase().includes(a)))
    .sort((a, b) => a.position.distanceTo(pos) - b.position.distanceTo(pos));
  return animals[0] || null;
}

function expandTargetNames(raw) {
  const name = sanitizeTarget(raw);
  if (!name) return [];
  if (BLOCK_ALIASES[name]) return BLOCK_ALIASES[name];
  return [name];
}

function findTargetBlockOrEntity(targetName, preferBlock = false, forAttack = false) {
  if (!targetName || !botRef) return null;
  const names = expandTargetNames(targetName);
  if (!names.length) return forAttack ? findNearestAnimal() : null;

  console.log(chalk.gray(`[Behavior] Searching for target: "${names.join('|')}" (preferBlock: ${preferBlock})`));

  const matchName = (hay) => names.some((n) => n && hay.includes(n));

  if (!preferBlock) {
    for (const e of lastVisionEntities) {
      const ename = (e.name || '').toLowerCase();
      if (forAttack && (ename === 'item' || ename.includes('item'))) continue;
      if (!matchName(ename) && !matchName(ename.replace(/ /g, '_'))) continue;

      const entity = Object.values(botRef.entities).find((ent) =>
        isLivingEntity(ent) &&
        ent.position.distanceTo(botRef.entity.position) < 30 &&
        ((ent.name && ent.name.toLowerCase().includes(ename)) ||
          (ent.username && ent.username.toLowerCase().includes(ename)))
      );
      if (entity) {
        console.log(chalk.gray(`[Behavior] Found entity from vision: ${entity.name || entity.username}`));
        return entity;
      }
    }

    const entity = Object.values(botRef.entities)
      .filter(isLivingEntity)
      .filter((e) =>
        e.position.distanceTo(botRef.entity.position) < 30 &&
        ((e.name && matchName(e.name.toLowerCase())) ||
          (e.username && matchName(e.username.toLowerCase())))
      )
      .sort((a, b) => a.position.distanceTo(botRef.entity.position) - b.position.distanceTo(botRef.entity.position))[0];

    if (entity) {
      console.log(chalk.gray(`[Behavior] Found entity: ${entity.name || entity.username}`));
      return entity;
    }

    if (forAttack) {
      const animal = findNearestAnimal();
      if (animal) {
        console.log(chalk.gray(`[Behavior] Fallback to nearest animal: ${animal.name}`));
        return animal;
      }
    }
  }

  // Prefer vision blocks (what the LLM was shown)
  const visionCandidates = lastVisionBlocks
    .filter((b) => matchName(b.name.toLowerCase()))
    .filter((b) => !b.name.includes('leaves') || names.some((n) => n.includes('leaves')))
    .sort((a, b) => a.distance - b.distance);

  for (const vb of visionCandidates) {
    const block = botRef.blockAt(new Vec3(vb.pos.x, vb.pos.y, vb.pos.z));
    if (block && block.name !== 'air') {
      console.log(chalk.gray(`[Behavior] Found block from vision: ${block.name} at ${block.position}`));
      return block;
    }
  }

  // Fallback: world scan — deprioritize leaves unless explicitly requested
  const wantLeaves = names.some((n) => n.includes('leaves'));
  const mcData = require('minecraft-data')(botRef.version);
  
  const matchingBlockIds = [];
  for (const block of Object.values(mcData.blocks)) {
    if (names.some((n) => block.name.includes(n))) {
      if (!wantLeaves && block.name.includes('leaves')) continue;
      matchingBlockIds.push(block.id);
    }
  }

  if (matchingBlockIds.length > 0) {
    const targetBlock = botRef.findBlock({
      matching: matchingBlockIds,
      maxDistance: 32,
      count: 1
    });

    if (targetBlock) {
      console.log(chalk.gray(`[Behavior] Found block via native search: ${targetBlock.name} at ${targetBlock.position}`));
      return targetBlock;
    }
  }

  console.log(chalk.gray(`[Behavior] Could NOT find target: "${names.join('|')}"`));
  return null;
}

async function unstick() {
  if (!botRef) return;
  botRef.clearControlStates();
  try { botRef.pathfinder.stop(); } catch (_) {}
  const yaw = botRef.entity.yaw + Math.PI * (Math.random() > 0.5 ? 0.6 : -0.6);
  await botRef.look(yaw, 0, false);
  botRef.setControlState('jump', true);
  botRef.setControlState('forward', true);
  await sleep(900);
  muscles.relaxAllMuscles();
}

function isPathStoppedError(e) {
  const msg = (e && e.message) || '';
  return e && (e.name === 'PathStopped' || msg.includes('Path was stopped') || msg.includes('Path timeout'));
}

// ── Action queue ─────────────────────────────────────────────────────────────

function executeAction(action, target) {
  if (!botRef || !botRef.entity) return Promise.resolve();
  return executeActionAndWait(action, target);
}

async function executeActionAndWait(action, target) {
  if (!botRef || !botRef.entity) return;
  if (behaviorActive) {
    actionQueue.push({ action, target });
    if (actionQueue.length > 1) actionQueue = actionQueue.slice(-1);
    await waitUntilIdle();
    return;
  }
  await runAction(action, target);
  while (actionQueue.length) {
    const next = actionQueue.shift();
    await runAction(next.action, next.target);
  }
}

function waitUntilIdle(maxMs = 30000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      if (!behaviorActive && !muscles.isActionLocked()) return resolve();
      if (Date.now() - start > maxMs) return resolve();
      setTimeout(tick, 150);
    };
    tick();
  });
}

async function runAction(action, target) {
  if (!botRef || !botRef.entity) return;
  behaviorActive = true;
  let muscleResult = null;
  const cleanTarget = sanitizeTarget(target);
  let act = '';

  try {
    act = (action || '').toUpperCase();

    if (botRef.health < 10 && act !== 'ATTACK') {
      const monster = nearestMonster();
      if (monster) {
        logAct(`Reflex: Fleeing from ${monster.name}!`);
        await flee(monster);
        setActionResult(true, 'fled');
        return;
      }
    }

    if (act === 'EAT' && !hasFoodInInventory()) {
      logAct('No food to eat — skipping.');
      setActionResult(false, 'no food');
      return;
    }

    logAct(`[ACTION] ${act} ${cleanTarget || target || ''}`);

    switch (act) {
      case 'STOP':
        await stopAndStay();
        muscleResult = { ok: true, detail: 'stopped' };
        break;

      case 'MOVE_TO': {
        const dest = findTargetBlockOrEntity(cleanTarget || target);
        if (dest?.position) {
          logAct(`Moving to ${dest.name || dest.username || target}`);
          try { botRef.pathfinder.stop(); } catch (_) {}
          await sleep(200);
          muscleResult = await muscles.pathfindToBlock(dest.position);
        } else {
          logAct(`Could not find ${target} to move to.`);
          muscleResult = { ok: false, detail: `target ${target} not found` };
        }
        break;
      }

      case 'MINE_BLOCK': {
        const block = findTargetBlockOrEntity(cleanTarget || target, true);
        if (block?.position) {
          logAct(`Mining ${block.name}`);
          muscleResult = await muscles.mineBlockAt(block.position);
        } else {
          logAct(`Could not find ${target} to mine.`);
          muscleResult = { ok: false, detail: `block ${target} not found` };
        }
        break;
      }

      case 'PLACE_BLOCK':
        muscleResult = await muscles.placeBlock((target || '').toLowerCase());
        break;

      case 'CRAFT':
        muscleResult = await craftItem(target);
        break;

      case 'ATTACK': {
        const enemy = findTargetBlockOrEntity(cleanTarget || target, false, true);
        if (enemy) {
          logAct(`Attacking ${enemy.username || enemy.name}`);
          const weapons = botRef.inventory.items().filter((i) => i.name.includes('sword') || i.name.includes('axe'));
          if (weapons.length) await muscles.equipItem(weapons[0].name);
          await muscles.lookAtEntity(enemy);
          botRef.pathfinder.setGoal(new goals.GoalFollow(enemy, 2), true);
          await sleep(2000);
          try { botRef.pathfinder.stop(); } catch (_) {}
          if (botRef.entity.position.distanceTo(enemy.position) < 4) {
            botRef.attack(enemy);
            require('../body/physiology').addDopamine(2);
            muscleResult = { ok: true, detail: `attacked ${enemy.name || enemy.username}` };
          } else {
            muscleResult = { ok: false, detail: 'too far to attack' };
          }
        } else {
          logAct(`Could not find ${target} to attack.`);
          muscleResult = { ok: false, detail: `enemy ${target} not found` };
        }
        break;
      }

      case 'EQUIP':
        muscleResult = await muscles.equipItem((target || '').toLowerCase(), 'hand');
        break;

      case 'PICKUP_ITEM':
      case 'COLLECT_ITEM':
        muscleResult = await pickupDroppedItem(cleanTarget || target || '');
        break;

      case 'EQUIP_ARMOR': {
        const rawItem = (target || '').trim();
        if (!rawItem) {
          muscleResult = { ok: false, detail: 'no armor specified' };
          break;
        }
        const parts = rawItem.toLowerCase().split(':');
        const item = parts[0];
        const slot = parts[1] || 'torso';
        muscleResult = await muscles.equipItem(item, slot);
        break;
      }

      case 'THROW_ITEM':
      case 'DROP_ITEM': {
        const parts = (target || '').split(':');
        const item = parts[0];
        const count = parts[1] ? parseInt(parts[1], 10) : 1;
        muscleResult = await muscles.tossItem(item, count);
        break;
      }

      case 'SET_HOTBAR':
        muscleResult = muscles.setHotbarSlot(target);
        break;

      case 'SCROLL_HOTBAR':
        muscleResult = muscles.scrollHotbar((target || 'next').toLowerCase());
        break;

      case 'SWAP_HOTBAR':
        muscleResult = await muscles.swapToItem((target || '').toLowerCase());
        break;

      case 'LOOK_AT': {
        const ent = findTargetBlockOrEntity(target);
        if (ent?.position) {
          muscleResult = await muscles.lookAtPos(ent.position);
        } else {
          muscleResult = { ok: false, detail: `look target ${target} not found` };
        }
        break;
      }

      case 'USE_ITEM':
        muscleResult = await muscles.activateItem();
        break;

      case 'SNEAK':
        muscleResult = muscles.sneak(String(target).toLowerCase() === 'true');
        break;

      case 'SPRINT':
        muscleResult = muscles.sprint(String(target).toLowerCase() !== 'false');
        break;

      case 'JUMP':
        muscleResult = muscles.jump();
        break;

      case 'EXPLORE':
        muscleResult = await explore((cleanTarget || target || 'north').toLowerCase());
        break;

      case 'MOVE':
        muscleResult = await muscles.moveDirection((target || 'forward').toLowerCase(), 900);
        break;

      case 'EAT': {
        const ate = await tryEat();
        muscleResult = { ok: ate, detail: ate ? 'ate food' : 'no food' };
        break;
      }

      default:
        logAct(`Unknown action: ${act}`);
        muscleResult = { ok: false, detail: `unknown action ${act}` };
        break;
    }
  } catch (e) {
    if (isPathStoppedError(e)) {
      console.log(chalk.gray('[Behavior] Path interrupted — continuing.'));
      muscleResult = { ok: false, detail: 'path interrupted' };
    } else {
      console.log(chalk.red(`[Behavior] ${e.message}`));
      await unstick();
      muscleResult = { ok: false, detail: e.message };
    }
  } finally {
    if (muscleResult) {
      setActionResult(muscleResult.ok, muscleResult.detail);
      if (!muscleResult.ok) recordFailure(act, cleanTarget || target, muscleResult.detail);
    }
    behaviorActive = false;
  }
}

function inventoryCount(predicate) {
  if (!botRef?.inventory) return 0;
  return botRef.inventory.items()
    .filter((item) => predicate(item.name))
    .reduce((sum, item) => sum + item.count, 0);
}

function hasInventoryItem(predicate) {
  return inventoryCount(predicate) > 0;
}

function pickPlankRecipeName() {
  const existingPlanks = botRef.inventory.items().find((item) => PLANK_NAMES.includes(item.name));
  if (existingPlanks) return existingPlanks.name;

  const log = botRef.inventory.items().find((item) =>
    LOG_TO_PLANKS[item.name] || item.name.endsWith('_log') || item.name.endsWith('_stem')
  );

  if (log && LOG_TO_PLANKS[log.name]) return LOG_TO_PLANKS[log.name];
  return 'oak_planks';
}

function normalizeCraftTarget(targetName) {
  const raw = (targetName || '').toLowerCase().trim().replace(/\s+/g, '_');
  const aliases = {
    plank: 'planks',
    planks: 'planks',
    wood_planks: 'planks',
    craftingtable: 'crafting_table',
    workbench: 'crafting_table',
    sticks: 'stick',
    wood_pickaxe: 'wooden_pickaxe',
    wood_sword: 'wooden_sword',
    wood_axe: 'wooden_axe',
  };

  const aliased = aliases[raw] || raw;
  if (aliased === 'planks') return pickPlankRecipeName();
  return aliased;
}

function findCraftingTable(mcData, maxDistance = 5) {
  const tableBlock = mcData.blocksByName.crafting_table;
  if (!tableBlock || !botRef?.entity) return null;
  return botRef.findBlock({ matching: tableBlock.id, maxDistance });
}

async function ensureCraftingTableNearby(mcData) {
  let table = findCraftingTable(mcData);
  if (table) return { ok: true, table };

  const hasTableItem = hasInventoryItem((name) => name === 'crafting_table');
  if (!hasTableItem) return { ok: false, detail: 'need crafting table' };

  logAct('Placing crafting_table for recipe.');
  const placed = await muscles.placeBlock('crafting_table');
  if (!placed.ok) return placed;

  table = findCraftingTable(mcData, 6);
  if (!table) return { ok: false, detail: 'placed table but cannot locate it' };
  return { ok: true, table };
}

async function ensureBasicCraftingInputs(mcData, name) {
  const needsWoodMaterials = (
    name === 'crafting_table' ||
    name === 'stick' ||
    name.includes('wooden_') ||
    name.includes('stone_')
  );

  if (needsWoodMaterials && !hasInventoryItem((itemName) => PLANK_NAMES.includes(itemName))) {
    if (!hasInventoryItem((itemName) => LOG_TO_PLANKS[itemName] || itemName.endsWith('_log') || itemName.endsWith('_stem'))) {
      return { ok: false, detail: 'missing logs for planks' };
    }
    const planksName = pickPlankRecipeName();
    const planks = await tryCraft(mcData, planksName);
    if (!planks.ok) return planks;
  }

  const needsSticks = name.includes('pickaxe') || name.includes('axe') || name.includes('sword');
  if (needsSticks && inventoryCount((itemName) => itemName === 'stick') < 2) {
    const sticks = await tryCraft(mcData, 'stick');
    if (!sticks.ok) return sticks;
  }

  if (name.includes('stone_') && inventoryCount((itemName) => COBBLE_NAMES.includes(itemName)) <= 0) {
    return { ok: false, detail: 'missing cobblestone' };
  }

  return { ok: true };
}

async function craftItem(targetName) {
  if (!botRef) return { ok: false, detail: 'no bot' };
  const mcData = require('minecraft-data')(botRef.version);
  const name = normalizeCraftTarget(targetName);

  const preflight = await ensureBasicCraftingInputs(mcData, name);
  if (!preflight.ok) return preflight;

  return await tryCraft(mcData, name);
}

async function tryCraft(mcData, name) {
  const item = mcData.itemsByName[name];
  if (!item) {
    logAct(`Don't know how to craft ${name}.`);
    return { ok: false, detail: `unknown recipe ${name}` };
  }

  const recipes = botRef.recipesFor(item.id, null, 1, null);
  if (!recipes.length) {
    logAct(`Missing ingredients to craft ${name}.`);
    return { ok: false, detail: 'missing ingredients' };
  }

  const needsTable = recipes[0].requiresTable;
  let table = null;
  if (needsTable) {
    const tableResult = await ensureCraftingTableNearby(mcData);
    if (!tableResult.ok) {
      logAct(`Need a crafting_table nearby to craft ${name}.`);
      return { ok: false, detail: tableResult.detail };
    }
    table = tableResult.table;
  }

  try {
    await botRef.craft(recipes[0], 1, table);
    logAct(`Crafted ${name}!`);
    require('../body/physiology').addDopamine(15);
    return { ok: true, detail: `crafted ${name}` };
  } catch (err) {
    logAct(`Craft failed: ${err.message}`);
    return { ok: false, detail: err.message };
  }
}

function nearestMonster() {
  return Object.values(botRef.entities).find((e) =>
    isLivingEntity(e) &&
    e.position.distanceTo(botRef.entity.position) < 10 &&
    HOSTILE_NAMES.some((h) => (e.name || '').toLowerCase().includes(h))
  );
}

async function stopAndStay() {
  try { botRef.pathfinder.stop(); } catch (_) {}
  muscles.relaxAllMuscles();
}

async function tryEat() {
  const food = botRef.inventory.items().find((i) => FOOD_NAMES.some((n) => i.name.includes(n)));
  if (!food) {
    logAct('No food to eat.');
    return false;
  }
  try {
    await muscles.equipItem(food.name);
    await botRef.consume();
    logAct(`Eating ${food.name}`);
    return true;
  } catch (_) {
    return false;
  }
}

async function flee(monster) {
  try { botRef.pathfinder.stop(); } catch (_) {}
  const yaw = botRef.entity.yaw + Math.PI + (Math.random() - 0.5) * 0.6;
  await botRef.look(yaw, -0.2, false);
  botRef.setControlState('sprint', true);
  botRef.setControlState('forward', true);
  botRef.setControlState('jump', true);
  await sleep(2500);
  muscles.relaxAllMuscles();
}

function getLastDigBlockName() {
  return lastDigBlockName;
}

module.exports = {
  init,
  executeAction,
  executeActionAndWait,
  getBehaviorLog,
  setVisionContext,
  isBusy,
  hasFoodInInventory,
  getLastDigBlockName,
  getLastActionResult,
  waitUntilIdle,
  sanitizeTarget,
  findNearestAnimal,
  getVisibleAnimals,
  getFailureSummary,
  clearFailureLog,
  AVAILABLE_ACTIONS,
};
