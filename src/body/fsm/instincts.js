/**
 * instincts.js — Hardcoded survival instincts, zero LLM latency.
 *
 * Think of this as 10,000 years of Minecraft evolution compressed into code.
 * These fire synchronously from the 100ms sensory tick, BEFORE the LLM even wakes up.
 * The LLM (consciousness) operates on top of these — it can choose long-term goals,
 * but instincts will always interrupt if survival demands it.
 *
 * Priority tiers (higher = more urgent, interrupts everything below):
 *   10 — DEATH_FLEE:    monster within 4 blocks, health critical
 *   9  — PAIN_FLINCH:   just got hit — jerk away instantly
 *   8  — DROWN_SURFACE: underwater and oxygen critically low
 *   7  — FLEE_DANGER:   hostile within 8 blocks, health < 8
 *   6  — EAT_STARVING:  food <= 3 (starvation damage incoming)
 *   5  — FLEE_NIGHT:    night + hostile nearby + no shelter
 *   4  — EAT_HUNGRY:    food <= 10 + food in inventory
 *   3  — EQUIP_WEAPON:  hostile nearby + holding nothing useful
 *   2  — AVOID_LAVA:    lava block within 2 blocks
 *   1  — WANDER_IDLE:   nothing to do, been still > 8s
 */

const chalk = require('chalk');
const muscles = require('../muscles');
const { HOSTILE_NAMES, FOOD_NAMES } = require('../../constants');

// ── State ────────────────────────────────────────────────────────────────────
let botRef = null;
let lastInstinctName = null;
let lastInstinctTs = 0;
let lastHitTs = 0;         // timestamp of last entityHurt event
let lastMovedTs = Date.now();
let lastPos = null;

// Cooldowns per instinct (ms) — prevents thrash-loops
const COOLDOWNS = {
  DEATH_FLEE:    2000,
  PAIN_FLINCH:   800,
  DROWN_SURFACE: 1500,
  FLEE_DANGER:   3000,
  EAT_STARVING:  5000,
  FLEE_NIGHT:    8000,
  EAT_HUNGRY:    6000,
  EQUIP_WEAPON:  4000,
  AVOID_LAVA:    2000,
  WANDER_IDLE:   10000,
};

const lastFired = {};

// ── Init ─────────────────────────────────────────────────────────────────────

function initInstincts(bot) {
  botRef = bot;

  // Track last hit timestamp — used by PAIN_FLINCH
  bot.on('entityHurt', (entity) => {
    if (entity === bot.entity) lastHitTs = Date.now();
  });

  // Track last movement for WANDER_IDLE
  setInterval(() => {
    if (!bot.entity) return;
    const pos = bot.entity.position;
    if (lastPos && pos.distanceTo(lastPos) > 0.3) {
      lastMovedTs = Date.now();
    }
    lastPos = pos.clone();
  }, 500);

  console.log(chalk.green('[Instincts] Survival instincts online.'));
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function canFire(name) {
  const cd = COOLDOWNS[name] ?? 1000;
  const last = lastFired[name] ?? 0;
  return Date.now() - last >= cd;
}

function fired(name) {
  lastFired[name] = Date.now();
  lastInstinctName = name;
  lastInstinctTs = Date.now();
}

function nearestHostile(maxDist = 16) {
  if (!botRef?.entity) return null;
  const pos = botRef.entity.position;
  let closest = null;
  let closestDist = maxDist;

  for (const e of Object.values(botRef.entities)) {
    if (!e.position || e === botRef.entity) continue;
    const name = (e.name || '').toLowerCase();
    if (!HOSTILE_NAMES.some(h => name.includes(h))) continue;
    const d = e.position.distanceTo(pos);
    if (d < closestDist) { closestDist = d; closest = e; }
  }
  return closest;
}

function hasFoodItem() {
  if (!botRef) return false;
  return botRef.inventory.items().some(i => FOOD_NAMES.some(n => i.name.includes(n)));
}

function hasWeapon() {
  if (!botRef) return false;
  const held = botRef.heldItem;
  if (held && (held.name.includes('sword') || held.name.includes('axe'))) return true;
  return botRef.inventory.items().some(i => i.name.includes('sword') || i.name.includes('axe'));
}

function isNight() {
  const t = botRef?.time?.timeOfDay ?? 0;
  return t > 13000 && t < 23000;
}

function lavaWithin(blocks = 3) {
  if (!botRef?.entity) return false;
  const pos = botRef.entity.position.floored();
  for (let dx = -blocks; dx <= blocks; dx++) {
    for (let dy = -2; dy <= 1; dy++) {
      for (let dz = -blocks; dz <= blocks; dz++) {
        const b = botRef.blockAt(pos.offset(dx, dy, dz));
        if (b && (b.name === 'lava' || b.name === 'flowing_lava')) return true;
      }
    }
  }
  return false;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function fleeFrom(entity) {
  if (!botRef?.entity) return;
  try { botRef.pathfinder?.stop(); } catch (_) {}
  muscles.relaxAllMuscles();

  const dx = botRef.entity.position.x - entity.position.x;
  const dz = botRef.entity.position.z - entity.position.z;
  const dist = Math.sqrt(dx * dx + dz * dz);
  const yaw = dist > 0
    ? Math.atan2(dx, dz) + Math.PI   // face away
    : botRef.entity.yaw + Math.PI;

  await botRef.look(yaw + (Math.random() - 0.5) * 0.4, -0.1, false).catch(() => {});
  muscles.setMuscle('sprint', true);
  muscles.setMuscle('forward', true);
  muscles.setMuscle('jump', true);
  await sleep(400);
  muscles.setMuscle('jump', false);
  setTimeout(() => {
    muscles.setMuscle('sprint', false);
    muscles.setMuscle('forward', false);
  }, 2200);
}

async function flinchAway() {
  if (!botRef?.entity) return;
  // Find what hit us and jerk away from it
  const attacker = Object.values(botRef.entities).find(e =>
    e !== botRef.entity && e.position &&
    e.position.distanceTo(botRef.entity.position) < 8 &&
    (e.username || e.type === 'mob')
  );

  const dx = attacker ? botRef.entity.position.x - attacker.position.x : Math.cos(botRef.entity.yaw + Math.PI);
  const dz = attacker ? botRef.entity.position.z - attacker.position.z : Math.sin(botRef.entity.yaw + Math.PI);
  const len = Math.sqrt(dx * dx + dz * dz) || 1;

  botRef.entity.velocity.x = (dx / len) * 0.45;
  botRef.entity.velocity.y = 0.4;
  botRef.entity.velocity.z = (dz / len) * 0.45;

  muscles.setMuscle('jump', true);
  await sleep(180);
  muscles.setMuscle('jump', false);
}

async function doEat() {
  if (!botRef) return;
  const food = botRef.inventory.items().find(i => FOOD_NAMES.some(n => i.name.includes(n)));
  if (!food) return;
  try {
    await botRef.equip(food, 'hand');
    await botRef.consume();
  } catch (_) {}
}

async function equipBestWeapon() {
  if (!botRef) return;
  const sword = botRef.inventory.items().find(i => i.name.includes('sword'));
  const axe   = botRef.inventory.items().find(i => i.name.includes('axe'));
  const weapon = sword || axe;
  if (weapon) {
    try { await botRef.equip(weapon, 'hand'); } catch (_) {}
  }
}

async function surfaceFromWater() {
  if (!botRef?.entity) return;
  muscles.setMuscle('jump', true);
  muscles.setMuscle('sprint', false);
  await sleep(800);
  muscles.setMuscle('jump', false);
}

async function wanderIdle() {
  if (!botRef?.entity) return;
  const dirs = ['forward', 'back', 'left', 'right'];
  const pick = dirs[Math.floor(Math.random() * dirs.length)];
  const yawVariation = (Math.random() - 0.5) * Math.PI;
  await botRef.look(botRef.entity.yaw + yawVariation, 0, false).catch(() => {});
  muscles.setMuscle(pick, true);
  muscles.setMuscle('sprint', Math.random() > 0.5);
  await sleep(600 + Math.random() * 800);
  muscles.relaxAllMuscles();
}

// ── Main evaluate — called every sensory tick ─────────────────────────────────

/**
 * Evaluates all survival conditions in priority order.
 * Returns the instinct that fired (or null) so the nervous system knows
 * whether to skip the LLM cycle for this tick.
 *
 * @param {object} snapshot — current sensory snapshot
 * @returns {{ name: string, priority: number } | null}
 */
async function evaluate(snapshot) {
  if (!botRef?.entity) return null;

  const health  = snapshot.health ?? 20;
  const food    = snapshot.food   ?? 20;
  const oxygen  = snapshot.oxygen ?? 20;
  const inWater = snapshot.inWater ?? false;
  const hostile = nearestHostile(16);
  const hostileInfo = hostile ? `${hostile.name}@${hostile.position.distanceTo(botRef.entity.position).toFixed(1)}m` : 'none';

  // Emit a compact vitals line every ~5s so you can see live state without spam
  const now = Date.now();
  if (!evaluate._lastVitalsLog || now - evaluate._lastVitalsLog > 5000) {
    evaluate._lastVitalsLog = now;
    console.log(chalk.gray(
      `[Instincts] HP:${health} Food:${food} O2:${oxygen} Water:${inWater} ` +
      `Hostile:${hostileInfo} StillMs:${now - lastMovedTs} HitMs:${now - lastHitTs}`
    ));
  }

  // ── Priority 9: PAIN_FLINCH ──────────────────────────────────────────────
  const msSinceHit = now - lastHitTs;
  if (msSinceHit < 300 && canFire('PAIN_FLINCH')) {
    fired('PAIN_FLINCH');
    console.log(chalk.red(`[Instinct] ⚡ PAIN_FLINCH (hit ${msSinceHit}ms ago)`));
    flinchAway().catch(() => {});
    return { name: 'PAIN_FLINCH', priority: 9 };
  }

  // ── Priority 10: DEATH_FLEE ──────────────────────────────────────────────
  if (health <= 5) {
    if (hostile && canFire('DEATH_FLEE')) {
      fired('DEATH_FLEE');
      console.log(chalk.red(`[Instinct] ⚡ DEATH_FLEE — HP:${health} hostile:${hostileInfo}`));
      fleeFrom(hostile).catch(() => {});
      return { name: 'DEATH_FLEE', priority: 10 };
    } else if (!hostile) {
      console.log(chalk.gray(`[Instinct] HP critical (${health}) but no hostile in range — skipping DEATH_FLEE`));
    }
  }

  // ── Priority 8: DROWN_SURFACE ────────────────────────────────────────────
  if (inWater && oxygen <= 3) {
    if (canFire('DROWN_SURFACE')) {
      fired('DROWN_SURFACE');
      console.log(chalk.cyan(`[Instinct] ⚡ DROWN_SURFACE — O2:${oxygen}`));
      surfaceFromWater().catch(() => {});
      return { name: 'DROWN_SURFACE', priority: 8 };
    }
  }

  // ── Priority 7: FLEE_DANGER ──────────────────────────────────────────────
  if (health <= 8 && hostile) {
    if (canFire('FLEE_DANGER')) {
      fired('FLEE_DANGER');
      console.log(chalk.red(`[Instinct] ⚡ FLEE_DANGER — HP:${health} hostile:${hostileInfo}`));
      fleeFrom(hostile).catch(() => {});
      return { name: 'FLEE_DANGER', priority: 7 };
    } else {
      console.log(chalk.gray(`[Instinct] FLEE_DANGER on cooldown (${COOLDOWNS.FLEE_DANGER - (now - (lastFired['FLEE_DANGER'] ?? 0))}ms left)`));
    }
  }

  // ── Priority 6: EAT_STARVING ─────────────────────────────────────────────
  if (food <= 3) {
    if (hasFoodItem() && canFire('EAT_STARVING')) {
      fired('EAT_STARVING');
      console.log(chalk.yellow(`[Instinct] ⚡ EAT_STARVING — food:${food}`));
      doEat().catch(() => {});
      return { name: 'EAT_STARVING', priority: 6 };
    } else if (!hasFoodItem()) {
      console.log(chalk.gray(`[Instinct] Starving (food:${food}) but no food in inventory`));
    }
  }

  // ── Priority 4: EAT_HUNGRY ───────────────────────────────────────────────
  if (food <= 10 && hasFoodItem() && canFire('EAT_HUNGRY')) {
    fired('EAT_HUNGRY');
    console.log(chalk.yellow(`[Instinct] ⚡ EAT_HUNGRY — food:${food}`));
    doEat().catch(() => {});
    return { name: 'EAT_HUNGRY', priority: 4 };
  }

  // ── Priority 3: EQUIP_WEAPON ─────────────────────────────────────────────
  if (!hasWeapon() && hostile && canFire('EQUIP_WEAPON')) {
    fired('EQUIP_WEAPON');
    console.log(chalk.yellow(`[Instinct] ⚡ EQUIP_WEAPON — hostile nearby, bare hands`));
    equipBestWeapon().catch(() => {});
    return { name: 'EQUIP_WEAPON', priority: 3 };
  }

  // ── Priority 2: AVOID_LAVA ───────────────────────────────────────────────
  if (lavaWithin(3) && canFire('AVOID_LAVA')) {
    fired('AVOID_LAVA');
    console.log(chalk.red('[Instinct] ⚡ AVOID_LAVA'));
    await botRef.look(botRef.entity.yaw + Math.PI, 0, false).catch(() => {});
    muscles.setMuscle('sprint', true);
    muscles.setMuscle('forward', true);
    muscles.setMuscle('jump', true);
    setTimeout(() => muscles.relaxAllMuscles(), 1500);
    return { name: 'AVOID_LAVA', priority: 2 };
  }

  // ── Priority 1: WANDER_IDLE ──────────────────────────────────────────────
  const stillMs = now - lastMovedTs;
  if (stillMs > 9000 && canFire('WANDER_IDLE')) {
    fired('WANDER_IDLE');
    console.log(chalk.gray(`[Instinct] ⚡ WANDER_IDLE — still for ${(stillMs/1000).toFixed(1)}s`));
    wanderIdle().catch(() => {});
    return { name: 'WANDER_IDLE', priority: 1 };
  }

  return null;
}

function getLastInstinct() {
  return { name: lastInstinctName, ts: lastInstinctTs };
}

module.exports = { initInstincts, evaluate, getLastInstinct };
