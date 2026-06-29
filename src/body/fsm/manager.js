/**
 * fsm/manager.js — Action dispatcher between LLM consciousness and behavior.js
 *
 * Architecture:
 *   instincts.js  (priority 1-10, 0ms latency, hardcoded survival scripts)
 *        ↓  only if no instinct fired
 *   dispatchState (LLM consciousness, importance-gated, async)
 *        ↓
 *   behavior.js → muscles.js → mineflayer
 *
 * Key invariant: when an action is already RUNNING, dispatchState returns false
 * immediately unless the new dispatch has strictly higher importance. The nervous
 * system hot loop must check isRunning() before calling dispatchState to avoid
 * calling executeGoal() again while the bot is mid-action.
 */

const chalk  = require('chalk');
const emotions = require('../../brain/emotions');
const executor = require('../../brain/has/executor');

// ── Module state ─────────────────────────────────────────────────────────────
let botInstance   = null;
let fsmReady      = false;
let activeState   = null;   // { name, action, target, importance, startedAt }
let actionRunning = false;

const STATE_TTL_MS = 28_000;

// ── Init ─────────────────────────────────────────────────────────────────────

function initFSM(bot) {
  botInstance = bot;
  fsmReady    = true;
  activeState = null;
  actionRunning = false;
  console.log(chalk.green('[FSM] State machine ready.'));
}

// ── Public query — hot loop checks this before calling executeGoal ────────────
function isRunning() {
  return actionRunning || executor.isBusy();
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Returns true if the given name matches a registered HAS script.
 * Priority: HAS scripts are always preferred over legacy verb map.
 */
function isHasScript(name) {
  if (!name) return false;
  const scripts = executor.getAvailableScripts();
  return scripts.some(s => s.name === name);
}

function clearActive() {
  activeState = null;
}

function isExpired() {
  if (!activeState) return true;
  return Date.now() - activeState.startedAt >= STATE_TTL_MS;
}

// ── Core dispatch ─────────────────────────────────────────────────────────────

/**
 * Called by nervous_system.runThinkExecuteCycle() after the LLM responds.
 *
 * @param {string} stateName  - e.g. "GatherState" or "MINE_BLOCK"
 * @param {string} target     - item/entity/block name
 * @param {number} importance - 0.0 to 1.0
 * @returns {boolean} true if accepted
 */
function dispatchState(stateName, target, importance) {
  if (!fsmReady || !botInstance) {
    console.log(chalk.red('[FSM] dispatchState called before initFSM — ignoring.'));
    return false;
  }

  const imp = typeof importance === 'number' ? Math.max(0, Math.min(1, importance)) : 0.5;

  // ── Direct HAS script routing ──────────────────────────────────────────────
  // If the LLM returned a known HAS script name (e.g. "mine_log", "craft_wooden_pickaxe"),
  // bypass the old verb map entirely and route straight to executor.
  const hasScript = isHasScript(stateName);
  const action = hasScript ? stateName : stateName; // always use the name directly — executor handles routing

  console.log(chalk.cyan(`[FSM] dispatch requested: "${stateName}"${hasScript ? ' [HAS]' : ''} → "${target || 'none'}" imp:${imp.toFixed(2)} | running:${actionRunning} activeState:${activeState?.name ?? 'none'}`));

  // Already running an action — only interrupt if incoming importance is strictly higher
  if (actionRunning) {
    if (!activeState || imp <= activeState.importance) {
      console.log(chalk.yellow(`[FSM] ✗ Blocked — busy with "${activeState?.name}" (imp:${activeState?.importance?.toFixed(2) ?? '?'}), new imp:${imp.toFixed(2)} not high enough`));
      return false;
    }
    console.log(chalk.yellow(`[FSM] ⚡ Preempting "${activeState?.name}" (imp:${activeState?.importance?.toFixed(2)}) with "${stateName}" (imp:${imp.toFixed(2)})`));
    try { botInstance.pathfinder?.stop(); } catch (_) {}
    executor.interrupt();
  }

  clearActive();
  activeState = { name: stateName, action, target, importance: imp, startedAt: Date.now() };

  console.log(chalk.cyanBright(`[FSM] ✓ Accepted → ${action}("${target || 'none'}") [imp:${imp.toFixed(2)}]`));

  _run(stateName, target, imp).catch(err => {
    console.log(chalk.red(`[FSM] "${stateName}" _run threw: ${err.message}`));
    actionRunning = false;
    clearActive();
  });

  return true;
}

async function _run(scriptName, target, importance) {
  actionRunning = true;
  console.log(chalk.cyanBright(`[FSM] ▶ Starting ${scriptName}("${target || 'none'}")`))
  const start = Date.now();
  try {
    _onEntry(scriptName, importance);
    await executor.executeScript(scriptName, { target });
    const ms = Date.now() - start;
    console.log(chalk.cyanBright(`[FSM] ■ Finished ${scriptName} in ${ms}ms`));
    _onExit(scriptName, true);
  } catch (err) {
    console.log(chalk.red(`[FSM] ■ ${scriptName} threw after ${Date.now() - start}ms: ${err.message}`));
    _onExit(scriptName, false);
  } finally {
    actionRunning = false;
    if (activeState?.name === scriptName) {
      console.log(chalk.gray(`[FSM] clearActive after ${scriptName}`));
      clearActive();
    }
  }
}

// ── Emotion side-effects ──────────────────────────────────────────────────────

function _onEntry(action, importance) {
  switch (action) {
    case 'ATTACK':
      emotions.reflect({ aggression: 0.08, wrath: 0.04 });
      break;
    case 'EAT':
      emotions.triggerEvent('eat_food', 0.1);
      break;
    case 'MINE_BLOCK':
    case 'CRAFT':
      emotions.reflect({ curiosity: 0.03, pride: 0.02 });
      break;
    case 'EXPLORE':
      if (importance > 0.7) emotions.triggerEvent('took_damage', 0.03);
      break;
    default: break;
  }
}

function _onExit(action, success) {
  if (!success) { emotions.triggerEvent('failed_action', 0.08); return; }
  if (action === 'MINE_BLOCK' || action === 'CRAFT') emotions.reflect({ pride: 0.05 });
  if (action === 'ATTACK')  emotions.reflect({ aggression: -0.04, pride: 0.04 });
}

// ── Tick ──────────────────────────────────────────────────────────────────────

/**
 * Called every hot-loop cycle. Clears states that have expired their TTL.
 */
function updateFSM() {
  if (!fsmReady) return;
  if (activeState && isExpired() && !actionRunning) {
    console.log(chalk.gray(`[FSM] TTL expired for "${activeState.name}" after ${STATE_TTL_MS/1000}s — clearing`));
    clearActive();
  }
}

// ── Introspection ─────────────────────────────────────────────────────────────

function getActiveState() {
  return activeState ? { ...activeState } : null;
}

module.exports = {
  initFSM,
  dispatchState,
  updateFSM,
  isRunning,
  getActiveState
};
