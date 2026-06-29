const { think, isBusy } = require('./llm');
const chalk = require('chalk');
const muscleMemory = require('./muscle_memory');

/**
 * learning.js
 * Crystallizes experiences into LanceDB muscle-memory reflexes.
 */

/** Fast heuristic reflex — no Deep LLM needed */
async function crystallizeSimpleReflex(snapshot, eventType) {
  // snapshotToVector now takes only snapshot (24-dim, no hits arg)
  const vector = muscleMemory.snapshotToVector(snapshot);
  let action = null;

  switch (eventType) {
    case 'pain':
      action = { type: 'muscle_control', control: 'sprint', state: true, durationMs: 1500 };
      break;
    case 'starving':
      action = { type: 'muscle_control', control: 'forward', state: true, durationMs: 2000 };
      break;
    case 'drowned':
      action = { type: 'muscle_control', control: 'jump', state: true, durationMs: 800 };
      break;
    default:
      return;
  }

  await muscleMemory.insertInstinct(vector, JSON.stringify(action), 'single');
  console.log(chalk.magenta(`[Learning] Crystallized ${eventType} reflex into muscle memory.`));
}

/** Deep LLM reflection — only on major events, respects deep LLM cooldown */
async function reflectAndMutate(recentSnapshot, recentHits) {
  if (isBusy()) return;

  const prompt = `You are the Deep Brain of a survival AI.
Review this sensory snapshot: ${JSON.stringify(recentSnapshot)}
Recent hits: ${JSON.stringify(recentHits)}

If a fast reflex should be created for this situation, output ONE JSON object:
{"type":"muscle_control","control":"sprint|jump|forward|back","state":true,"durationMs":number}
Otherwise output: null`;

  const messages = [
    { role: 'system', content: 'Output ONLY JSON or null. No markdown.' },
    { role: 'user', content: prompt },
  ];

  const reply = await think(messages);
  if (!reply || reply.trim() === 'null') return;

  try {
    const jsonStr = reply.replace(/```json/g, '').replace(/```/g, '').trim();
    const action = JSON.parse(jsonStr);
    if (action.type) {
      const vector = muscleMemory.snapshotToVector(recentSnapshot);
      await muscleMemory.insertInstinct(vector, JSON.stringify(action), 'single');
      console.log(chalk.magenta(`[Deep Brain] Crystallized instinct: ${action.control}`));
    }
  } catch (e) {
    console.error(chalk.red(`[Deep Brain] Failed to parse instinct: ${e.message}`));
  }
}

/**
 * Crystallizes a successfully-completed muscle sequence into LanceDB.
 *
 * @param {object} snapshot                          — sensory snapshot AT THE MOMENT the sequence started
 * @param {Array<{muscle:string,state:boolean,ms:number}>} steps — the recorded sequence steps
 * @param {'success'|'failure'} outcome              — only 'success' leads to storage
 */
async function crystallizeSequence(snapshot, steps, outcome) {
  if (!steps || steps.length === 0) return;

  const vector = muscleMemory.snapshotToVector(snapshot);

  if (outcome === 'success') {
    const action = JSON.stringify({ type: 'sequence', steps });
    await muscleMemory.insertInstinct(vector, action, 'sequence', 1, 0);
    console.log(chalk.magenta(
      `[Learning] Crystallized successful sequence (${steps.length} steps) into muscle memory.`
    ));
  } else {
    // On failure we don't store; future work could penalise via failCount
    console.log(chalk.yellow(
      `[Learning] Sequence outcome was failure — not crystallizing.`
    ));
  }
}

module.exports = { reflectAndMutate, crystallizeSimpleReflex, crystallizeSequence };
