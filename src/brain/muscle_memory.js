const lancedb = require('@lancedb/lancedb');
const path = require('path');
const chalk = require('chalk');
const muscles = require('../body/muscles');

/**
 * muscle_memory.js
 * The "0ms" reflex layer using LanceDB. Checks the real-time deterministic
 * sensory vector against stored instinct vectors. If similarity is very high,
 * it immediately fires the muscle action — either a single control or a
 * multi-step timed sequence (Playback Engine).
 *
 * LanceDB Schema (v2 — 24-dim):
 * {
 *   vector:       Float32Array(24),  — sensory context fingerprint
 *   action:       string (JSON),     — serialised action or sequence
 *   type:         string,            — 'single' | 'sequence'
 *   successCount: int,               — reinforcement counter
 *   failCount:    int,               — negative reinforcement counter
 * }
 *
 * Vector layout:
 *  dims  0- 1 : vitals        (health/20, food/20)
 *  dims  2- 5 : nearest entity (dist/20, isHostile, isAnimal, yDelta/10)
 *  dims  6- 9 : movement state (isMoving, isSprinting, inWater, onGround)
 *  dims 10-13 : environment   (timeOfDay/24000, isNight, biomeHeat, frontSolid)
 *  dims 14-23 : padding       (reserved — all 0)
 */

const DB_PATH = path.join(__dirname, '../../data/lancedb_instincts');
const VECTOR_SIZE = 24;
const DISTANCE_THRESHOLD = 3.0; // L2 distance below which a reflex fires

let table = null;

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clamp(val, min, max) {
  return Math.min(Math.max(val, min), max);
}

// ─────────────────────────────────────────────────────────────────────────────
// DB init
// ─────────────────────────────────────────────────────────────────────────────

async function initLanceDB() {
  try {
    const db = await lancedb.connect(DB_PATH);
    const tableNames = await db.tableNames();

    if (!tableNames.includes('instincts')) {
      // Bootstrap with one sentinel record so LanceDB can infer the schema.
      const seed = [{
        vector:       Array(VECTOR_SIZE).fill(0),
        action:       '{}',
        type:         'single',
        successCount: 0,
        failCount:    0,
      }];
      table = await db.createTable('instincts', seed);
      console.log(chalk.green('[Muscle Memory] Created new LanceDB table (v2, 24-dim).'));
    } else {
      table = await db.openTable('instincts');
      console.log(chalk.green('[Muscle Memory] Connected to LanceDB instincts table (v2, 24-dim).'));
    }
  } catch (err) {
    console.error(chalk.red(`[Muscle Memory] Failed to init LanceDB: ${err.message}`));
  }
}

initLanceDB();

// ─────────────────────────────────────────────────────────────────────────────
// snapshotToVector — 24-dim sensory fingerprint
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Converts a live sensory snapshot into a strict 24-dimensional Float32 vector.
 *
 * @param {object} snapshot — the full sensory snapshot from the perceive cycle
 * @returns {number[]} length-24 array suitable for LanceDB
 */
function snapshotToVector(snapshot) {
  // ── dims 0-1 : vitals ──────────────────────────────────────────────────────
  const health = clamp((snapshot.health ?? 20) / 20, 0, 1);
  const food   = clamp((snapshot.food   ?? 20) / 20, 0, 1);

  // ── dims 2-5 : nearest entity ──────────────────────────────────────────────
  let nearestDist  = 1;   // normalised (1 = beyond 20 blocks)
  let isHostile    = 0;
  let isAnimal     = 0;
  let entityYDelta = 0;   // normalised — positive = entity above bot

  if (snapshot.vision && snapshot.vision.entities && snapshot.vision.entities.length > 0) {
    const ent = snapshot.vision.entities[0];
    nearestDist  = clamp((ent.distance ?? 20) / 20, 0, 1);
    entityYDelta = clamp((ent.height   ?? 0)  / 10, -1, 1);

    const name = (ent.name || ent.type || '').toLowerCase();
    const HOSTILE_KEYWORDS = [
      'zombie', 'skeleton', 'creeper', 'spider', 'witch', 'enderman', 'blaze',
      'phantom', 'pillager', 'vindicator', 'ravager', 'guardian', 'elder_guardian',
      'shulker', 'slime', 'magma_cube', 'hoglin', 'zoglin', 'piglin_brute',
    ];
    const ANIMAL_KEYWORDS = [
      'cow', 'pig', 'sheep', 'chicken', 'horse', 'donkey', 'mule', 'rabbit',
      'fox', 'bee', 'wolf', 'cat', 'ocelot', 'llama', 'axolotl', 'squid',
      'glow_squid', 'frog',
    ];

    isHostile = HOSTILE_KEYWORDS.some((k) => name.includes(k)) ? 1 : 0;
    isAnimal  = ANIMAL_KEYWORDS.some((k) => name.includes(k))  ? 1 : 0;
  }

  // ── dims 6-9 : movement state ──────────────────────────────────────────────
  const prop        = snapshot.proprioception ?? {};
  const state       = prop.state ?? {};
  const isMoving    = (prop.isMoving || state.forward || state.back || state.left || state.right) ? 1 : 0;
  const isSprinting = state.sprint  ? 1 : 0;
  const inWater     = snapshot.inWater  ? 1 : 0;
  const onGround    = (snapshot.onGround ?? true) ? 1 : 0;

  // ── dims 10-13 : environment ───────────────────────────────────────────────
  const timeRaw  = snapshot.timeOfDay ?? 0; // 0-24000
  const timeNorm = clamp(timeRaw / 24000, 0, 1);
  const isNight  = (timeRaw > 13000 && timeRaw < 23000) ? 1 : 0;

  // Rough biome heat from snapshot.biome string if provided
  const biome = (snapshot.biome || '').toLowerCase();
  let biomeHeat = 0.5; // temperate default
  if (biome.includes('desert') || biome.includes('savanna') || biome.includes('badlands')) {
    biomeHeat = 1.0;
  } else if (biome.includes('snowy') || biome.includes('frozen') || biome.includes('ice')) {
    biomeHeat = 0.0;
  } else if (biome.includes('jungle') || biome.includes('swamp')) {
    biomeHeat = 0.75;
  }

  // Block in front is solid — read from vision.blocks if available
  let frontSolid = 0;
  if (snapshot.vision && snapshot.vision.blocks && snapshot.vision.blocks.length > 0) {
    const front = snapshot.vision.blocks.find(
      (b) => b.relative === 'front' || b.face === 'front'
    );
    frontSolid = (front && front.name !== 'air' && front.name !== 'cave_air') ? 1 : 0;
  }

  // ── dims 14-23 : padding (reserved for future dims) ───────────────────────
  const padding = Array(10).fill(0);

  return [
    // vitals
    health, food,
    // nearest entity
    nearestDist, isHostile, isAnimal, entityYDelta,
    // movement state
    isMoving, isSprinting, inWater, onGround,
    // environment
    timeNorm, isNight, biomeHeat, frontSolid,
    // padding
    ...padding,
  ];
}

// ─────────────────────────────────────────────────────────────────────────────
// Playback Engine
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Executes a multi-muscle timing sequence.
 * Each step fires after its `ms` delay relative to the PREVIOUS step.
 *
 * Example steps:
 *   [{muscle:'sprint', state:true,  ms:0},
 *    {muscle:'jump',   state:true,  ms:50},
 *    {muscle:'sprint', state:false, ms:600}]
 *
 * @param {Array<{muscle: string, state: boolean, ms: number}>} steps
 */
async function executeSequence(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return;

  for (const step of steps) {
    if (typeof step.ms === 'number' && step.ms > 0) {
      await sleep(step.ms);
    }
    muscles.setMuscle(step.muscle, step.state);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Single-action executor (legacy path)
// ─────────────────────────────────────────────────────────────────────────────

function executeAction(action) {
  if (!action) return;

  if (action.type === 'muscle_control' && action.control) {
    muscles.setMuscle(action.control, action.state);
    if (action.durationMs) {
      setTimeout(() => muscles.setMuscle(action.control, false), action.durationMs);
    }
  } else if (action.type === 'relax_all') {
    muscles.relaxAllMuscles();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// evaluate — the hot path (called every perception tick)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Evaluates the current snapshot against stored instincts.
 * Fires a reflex (single or sequence) if a very close match is found.
 *
 * @param {object} snapshot
 * @returns {boolean} true if a reflex fired
 */
async function evaluate(snapshot) {
  if (!table) return false;

  const currentVector = snapshotToVector(snapshot);

  try {
    const results = await table.search(currentVector).limit(1).execute();

    if (results.length > 0) {
      const best = results[0];

      // Only fire if the situation is essentially identical and action is non-trivial
      if (best._distance < DISTANCE_THRESHOLD && best.action && best.action !== '{}') {
        const action = JSON.parse(best.action);

        if (best.type === 'sequence' || action.type === 'sequence') {
          // Sequence — fire non-blocking so the perceive loop isn't stalled
          executeSequence(action.steps).catch((e) =>
            console.error(`[Muscle Memory] Sequence playback error: ${e.message}`)
          );
        } else {
          executeAction(action);
        }

        console.log(chalk.cyan(
          `[Muscle Memory] Reflex fired (${best.type ?? 'single'}, dist=${best._distance.toFixed(3)})`
        ));
        return true;
      }
    }
  } catch (e) {
    console.error(`[Muscle Memory] Search error: ${e.message}`);
  }

  return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// insertInstinct — write a new learned instinct to LanceDB
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Inserts a new instinct record into the LanceDB table.
 *
 * @param {number[]} vector          — 24-dim sensory fingerprint
 * @param {string}  actionJsonString — JSON string of the action/sequence
 * @param {string}  [type='single']  — 'single' | 'sequence'
 * @param {number}  [successCount=1] — initial success count
 * @param {number}  [failCount=0]    — initial fail count
 */
async function insertInstinct(vector, actionJsonString, type = 'single', successCount = 1, failCount = 0) {
  if (!table) {
    console.warn('[Muscle Memory] insertInstinct called before table was ready.');
    return;
  }

  // Ensure the vector is exactly VECTOR_SIZE long, padding or trimming as needed
  const paddedVector = Array(VECTOR_SIZE).fill(0);
  for (let i = 0; i < Math.min(vector.length, VECTOR_SIZE); i++) {
    paddedVector[i] = vector[i];
  }

  await table.add([{
    vector:       paddedVector,
    action:       actionJsonString,
    type,
    successCount,
    failCount,
  }]);
}

// ─────────────────────────────────────────────────────────────────────────────
// reinforceInstinct — bump successCount on the nearest matching instinct
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds the instinct whose vector is closest to the supplied vector and
 * increments its successCount by 1. Call this after a reflex leads to a
 * positive outcome (e.g. the bot survived the danger it responded to).
 *
 * Uses delete-then-reinsert since LanceDB v0.x has no in-place row updates.
 *
 * @param {number[]} vector — 24-dim sensory vector of the resolved situation
 */
async function reinforceInstinct(vector) {
  if (!table) return;

  try {
    const results = await table.search(vector).limit(1).execute();
    if (results.length === 0) return;

    const best = results[0];
    // Guard against reinforcing a completely unrelated instinct
    if (best._distance > DISTANCE_THRESHOLD * 2) return;

    const updated = {
      vector:       best.vector ?? vector,
      action:       best.action,
      type:         best.type ?? 'single',
      successCount: (best.successCount ?? 0) + 1,
      failCount:    best.failCount ?? 0,
    };

    // Delete old row by its unique action JSON, then reinsert with updated counts
    await table.delete(`action = '${best.action.replace(/'/g, "''")}' `);
    await table.add([updated]);

    console.log(chalk.green(
      `[Muscle Memory] Reinforced instinct (successCount=${updated.successCount}): ` +
      `${best.action.slice(0, 60)}…`
    ));
  } catch (e) {
    console.error(`[Muscle Memory] reinforceInstinct error: ${e.message}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Exports
// ─────────────────────────────────────────────────────────────────────────────

module.exports = {
  evaluate,
  snapshotToVector,
  insertInstinct,
  reinforceInstinct,
  executeSequence,    // exported so external callers can trigger playback directly
  VECTOR_SIZE,
  DISTANCE_THRESHOLD,
};
