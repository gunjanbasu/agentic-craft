const axios = require('axios');
const chalk = require('chalk');

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const DEFAULT_MODEL = 'openai/gpt-oss-120b'; // Blazing fast GPT OSS 120B

let llmBusy = false;

const telemetry = {
  totalRequests: 0,
  totalTokens: 0,
  promptTokens: 0,
  completionTokens: 0,
  errors: 0,
  lastError: null,
  activeCalls: 0,
  history: []
};

function getTelemetry() {
  return telemetry;
}

function parseJsonSafe(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]);
    } catch (e) {
      return null;
    }
  }
}

/**
 * Unified deep/fast reasoning using the Nvidia API.
 */
async function think(messages, { json = false, temperature = 0.5 } = {}) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) {
    console.error(chalk.red('[LLM] ✗ No NVIDIA_API_KEY provided in .env'));
    return null;
  }
  
  const model = process.env.NVIDIA_MODEL || DEFAULT_MODEL;

  try {
    llmBusy = true;
    telemetry.activeCalls++;
    telemetry.totalRequests++;
    
    const promptPreview = JSON.stringify(messages, null, 2);
    
    const start = Date.now();
    const response = await axios.post(NVIDIA_URL, {
      model,
      messages,
      temperature,
      max_tokens: 1024,
      response_format: json ? { type: 'json_object' } : undefined
    }, {
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      timeout: 30000
    });

    const ms = Date.now() - start;
    const raw = response.data.choices[0].message.content;
    const usage = response.data.usage || {};
    
    telemetry.promptTokens += usage.prompt_tokens || 0;
    telemetry.completionTokens += usage.completion_tokens || 0;
    telemetry.totalTokens += usage.total_tokens || 0;
    
    telemetry.history.unshift({
      timestamp: Date.now(),
      model,
      ms,
      prompt: promptPreview,
      response: raw,
      tokens: usage.total_tokens || 0
    });
    if (telemetry.history.length > 5) telemetry.history.pop();
    
    console.log(chalk.gray(`[LLM] ✓ ${model} responded in ${ms}ms`));
    llmBusy = false;
    telemetry.activeCalls = Math.max(0, telemetry.activeCalls - 1);

    if (json) {
      return parseJsonSafe(raw);
    }
    return raw;
  } catch (error) {
    llmBusy = false;
    telemetry.activeCalls = Math.max(0, telemetry.activeCalls - 1);
    telemetry.errors++;
    telemetry.lastError = error.message;
    console.error(chalk.red(`[LLM] ✗ Error: ${error.message}`));
    if (error.response?.data) console.error(chalk.red(JSON.stringify(error.response.data)));
    return null;
  }
}

/**
 * Motor Cortex — executeGoal
 * Formerly in fast_llm.js. Evaluates the goal and selects a HAS script.
 */
async function executeGoal(goal, snap, hasScriptsContext) {
  const health = snap?.health ?? '?';
  const food   = snap?.food   ?? '?';

  const entities = (snap?.vision?.entities ?? [])
    .slice(0, 8).map(e => `${e.name}(Dist:${e.distance}m)`).join(', ') || 'none';

  const blocks = (snap?.vision?.blocks ?? [])
    .slice(0, 10).map(b => `${b.name}(Dist:${b.distance}m, Light:${b.light || '?'})`).join(', ') || 'nothing visible';

  const inventory = (snap?.inventory ?? ['empty']).join(', ');

  const lastResult = snap?._lastActionResult
    ? `${snap._lastActionResult.ok ? 'OK' : 'FAIL'}: ${snap._lastActionResult.detail}`
    : 'none';

  const spatial = require('./spatial_memory');
  const recentPlacements = await new Promise(r => spatial.getRecentPlacedBlocks(3, r));
  const spatialMemStr = recentPlacements.length > 0 
    ? recentPlacements.map(p => `${p.name} at [X:${Math.floor(p.x)} Y:${Math.floor(p.y)} Z:${Math.floor(p.z)}]`).join(', ') 
    : 'none';
  const posStr = snap?.position ? `[X:${Math.floor(snap.position.x)} Y:${Math.floor(snap.position.y)} Z:${Math.floor(snap.position.z)}]` : 'unknown';

  const scripts = hasScriptsContext || '- bootstrap_tools [macro]\n- mine_log [micro]';

  const prompt =
`Goal: ${goal}
Available HAS Scripts:
${scripts}

SENSORS RIGHT NOW:
- Position: ${posStr}
- Spatial Memory (placed blocks): ${spatialMemStr}
- Health:${health}/20 Food:${food}/20
- Visible blocks: ${blocks}
- Visible entities: ${entities}
- Inventory: ${inventory}
- Recent feedback: ${lastResult}

RULES:
1. You must select EXACTLY ONE script from the "Available HAS Scripts" list above.
2. If the goal requires an item you don't have, find a script that crafts or gathers it.
3. Output ONLY flat JSON.
4. For spatial commands involving a player or location (e.g. "break block beneath MINExBlocK"), use break_block, place_block, look_at, or move_to_target and pass spatial targets as params.target (e.g. "@beneath:MINExBlocK", "@feet:MINExBlocK", "@look:MINExBlocK", or just "MINExBlocK").
5. If the goal is a one-off player command (like "stop", "come here", "break block"), set "goal_completed": true so you don't repeat the action endlessly.

Output Format:
{"script":"script_name", "params":{"target":"..."}, "thought":"I need wood to craft planks.", "importance":0.8, "goal_completed":false}`;

  console.log(chalk.blue(`[Motor Cortex] ⚡ Goal: "${goal.substring(0, 70)}"`));
  
  const parsed = await think([
    { role: 'system', content: 'You are a Minecraft bot motor cortex. Output ONLY valid flat JSON picking a script.' },
    { role: 'user', content: prompt }
  ], { json: true, temperature: 0.2 });

  if (!parsed) return null;

  let script = (parsed.script || parsed.action || '').trim();
  if (!script) {
    console.error(chalk.red(`[Motor Cortex] ✗ No script found in JSON.`));
    return null;
  }

  const params = parsed.params || {};
  // Legacy fallback mapping if the LLM hallucinated an old verb
  if (script === 'MINE_BLOCK') script = 'mine_log';
  if (script === 'CRAFT') script = 'craft_planks';

  const thought = parsed.thought ? String(parsed.thought).substring(0, 120) : '';
  const importance = typeof parsed.importance === 'number' ? parsed.importance : 0.5;
  const goal_completed = !!parsed.goal_completed;

  console.log(chalk.magentaBright(`[Motor Cortex] ✓ Script [${script}] (imp:${importance}) | thought: "${thought}"`));
  
  return { action: script, target: params.target || null, params, thought, importance, goal_completed };
}

/**
 * Generates a new HAS script and saves it to the sandbox.
 */
async function generateScript(goal, context) {
  const prompt = `You are a Minecraft AI developer. The bot needs a new HAS script for this goal: "${goal}"
Context: ${context}

Available ops:
- LOOK_AT (target)
- HOLD_LEFT_CLICK (target)
- RUN_MICRO (script)
- RUN_NANO (script)
- FEEDBACK_GATE (check, on_fail)
- WAIT (ms)
- OPEN_INVENTORY

Write a JSON script matching the HAS schema. Output ONLY valid JSON:
{
  "name": "script_name",
  "layer": "micro",
  "description": "...",
  "steps": [ ... ]
}`;

  console.log(chalk.cyan(`[Self-Programming] Generating script for goal: "${goal}"`));
  const raw = await think([{ role: 'system', content: 'Output ONLY JSON' }, { role: 'user', content: prompt }], { json: true, temperature: 0.1 });
  if (!raw || !raw.name) {
    console.error(chalk.red('[Self-Programming] Failed to generate valid JSON script.'));
    return null;
  }
  
  const fs = require('fs');
  const path = require('path');
  const layer = raw.layer === 'macro' ? 'macro' : 'micro';
  const filepath = path.join(__dirname, 'has', 'sandbox', layer, `${raw.name}.json`);
  fs.writeFileSync(filepath, JSON.stringify(raw, null, 2));
  console.log(chalk.green(`[Self-Programming] ✓ Saved new script: ${filepath}`));
  return raw.name;
}

function isBusy() {
  return llmBusy;
}

module.exports = { think, executeGoal, generateScript, isBusy, parseJsonSafe, getTelemetry };
