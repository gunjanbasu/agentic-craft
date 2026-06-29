/**
 * index.js  —  mc_ai_v2 entry point
 */

const { createBot }      = require('./src/bot');
const { logEvent, logSensorSnapshot, LOG_FILE } = require('./src/logger');
const { getVisionSnapshot }  = require('./src/senses/vision');
const hearing                = require('./src/senses/hearing');
const touch                  = require('./src/senses/touch');
const muscles                = require('./src/body/muscles');
const physiology             = require('./src/body/physiology');
const { startDisplay }       = require('./src/display');
const nervousSystem          = require('./src/brain/nervous_system');
const { getTelemetry }       = require('./src/brain/llm');
const executor               = require('./src/brain/has/executor');
const valueMemory            = require('./src/brain/value_memory');
const chalk                  = require('chalk');
const path                   = require('path');

const { initNervousSystem, processSensoryInput, processChat, startAutonomousChat, processDashboardCommand } = nervousSystem;
const { startDashboard, broadcastState, setChatCallback } = require('./src/dashboard/server');

// ── Create bot ───────────────────────────────────────────────────────────────
const bot = createBot();
const { pathfinder } = require('mineflayer-pathfinder');
bot.loadPlugin(pathfinder);

setChatCallback(processDashboardCommand);

// ── Attach body systems (before spawn) ───────────────────────────────────────
hearing.attach(bot, logEvent);
touch.attach(bot,   logEvent);
muscles.attach(bot);
physiology.attach(bot);

// ── Chat ─────────────────────────────────────────────────────────────────────
bot.on('chat', async (username, message) => {
  if (username === bot.username) return;
  console.log(chalk.white(`<${username}> ${message}`));

  // Look at speaker if nearby
  const speakerEntity = Object.values(bot.entities).find(e => e.username === username);
  if (speakerEntity && speakerEntity.position) {
    bot.lookAt(speakerEntity.position.offset(0, 1.6, 0)).catch(() => {});
  }

  const inventoryItems = bot.inventory ? bot.inventory.items().map(i => `${i.count}x ${i.name}`) : [];
  const snapshot = {
    vision: getVisionSnapshot(bot),
    health: bot.health,
    food: bot.food,
    physiology: physiology.getPhysiologyState(),
    timeOfDay: bot.time ? bot.time.timeOfDay : 0,
    isRaining: bot.isRaining,
    inWater: bot.entity?.isInWater ?? false,
    oxygen: bot.oxygenLevel ?? 20,
    biome: bot.entity?.position ? bot.blockAt(bot.entity.position)?.biome?.name || 'unknown' : 'unknown',
    inventory: inventoryItems.length > 0 ? inventoryItems : ['empty'],
    proprioception: muscles.getProprioception()
  };

  try {
    await processChat(username, message, snapshot);
  } catch (e) {
    console.error('Chat error:', e.message);
  }
});

// ── Lifecycle events ──────────────────────────────────────────────────────────
bot.on('login', () => logEvent('SYSTEM', `Bot logged in as ${bot.username}`));
bot.on('error', (err) => logEvent('ERROR', err.message ?? String(err)));
bot.on('kicked', (reason) => logEvent('KICKED', `Kicked: ${reason}`));
bot.on('end', () => logEvent('SYSTEM', 'Connection ended'));

// ── Reinforcement Learning Events (Pain & Reward) ─────────────────────────────

bot.on('entityHurt', (entity) => {
  if (entity.username !== bot.username || !bot.entity) return;

  // Search up to 8 blocks — 5 was too tight for some hit scenarios
  const attacker = Object.values(bot.entities).find(e =>
    e.position &&
    e.position.distanceTo(bot.entity.position) < 8 &&
    (e.username || e.type === 'mob') &&
    e !== bot.entity &&
    e.username !== bot.username
  );

  const horizontalForce = 0.42;
  const verticalForce   = 0.38;

  if (attacker && attacker.position) {
    const dx = bot.entity.position.x - attacker.position.x;
    const dz = bot.entity.position.z - attacker.position.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    const recentAction = (executor.getRecentScripts().slice(-1)[0] || 'nothing') || 'nothing';
    const context = `Hurt me while I was ${recentAction}.`;
    valueMemory.tag(`player:${attacker.username || attacker.name}`, -0.6, ['fear', 'pain_source'], context);
    console.log(chalk.red(`[RL] PAIN event: tagged ${attacker.username || attacker.name} as dangerous.`));

    if (dist > 0) {
      bot.entity.velocity.x = (dx / dist) * horizontalForce;
      bot.entity.velocity.y = verticalForce;
      bot.entity.velocity.z = (dz / dist) * horizontalForce;
    }
  } else {
    // Unknown source (fall, fire, explosion) — pop upward with a small random horizontal push
    // so the bot visually reacts instead of standing perfectly still
    const angle = Math.random() * Math.PI * 2;
    bot.entity.velocity.x = Math.cos(angle) * 0.2;
    bot.entity.velocity.y = verticalForce;
    bot.entity.velocity.z = Math.sin(angle) * 0.2;
  }
});

let lastHealth = 20;
let lastFood = 20;
bot.on('health', () => {
  const hpIncrease = bot.health > lastHealth;
  const foodIncrease = bot.food > lastFood;

  if (!bot.entity) return;

  if (hpIncrease || foodIncrease) {
    if (foodIncrease && lastFood <= 6) {
      // Big dopamine for eating when very hungry
      const physiology = require('./src/body/physiology');
      physiology.addDopamine(25);
      console.log(chalk.green(`[RL] Ate food while starving! Massive dopamine hit.`));
    }

    // Only tag player as helpful when food increased (ate something), not passive HP regen
    if (foodIncrease) {
      const helper = Object.values(bot.entities).find(e =>
        e.position.distanceTo(bot.entity.position) < 6 && e.username && e.username !== bot.username
      );

      if (helper) {
        const recentAction = (executor.getRecentScripts().slice(-1)[0] || 'nothing') || 'nothing';
        const context = `Fed me while I was ${recentAction}.`;
        valueMemory.tag(`player:${helper.username}`, +0.4, ['trust', 'reward_source'], context);
        console.log(chalk.green(`[RL] REWARD event: tagged ${helper.username} as helpful.`));
      }
    }
  }

  lastHealth = bot.health;
  lastFood = bot.food;
});

bot.on('diggingCompleted', (block) => {
  const dugName = executor.getLastActionTarget();
  if (!dugName || block.name === 'air' || block.name === 'cave_air') {
    if (dugName && dugName !== 'air') {
      const physiology = require('./src/body/physiology');
      physiology.addDopamine(dugName.includes('log') ? 12 : 5);
      console.log(chalk.green(`[RL] Successfully mined ${dugName}. Dopamine +${dugName.includes('log') ? 12 : 5}.`));
    }
    return;
  }
  const physiology = require('./src/body/physiology');
  physiology.addDopamine(5);
  console.log(chalk.green(`[RL] Successfully mined ${block.name}. Slight dopamine hit.`));
});

// ── Spawn: start everything ───────────────────────────────────────────────────
bot.once('spawn', async () => {
  logEvent('SYSTEM', 'James spawned into the world');

  // Init brain with bot reference
  await initNervousSystem(bot);

  // Start autonomous chat (needs bot ref)
  startAutonomousChat();

  console.clear();
  console.log(chalk.cyanBright('\n  James is alive. Sensory system online.\n'));
  console.log(chalk.gray(`  Session log: ${path.basename(LOG_FILE)}\n`));
  startDashboard();

  // Live console dashboard (Disabled to allow raw brain logs)
  /*
  startDisplay(
    bot,
    getVisionSnapshot,
    hearing.getRecentSounds,
    touch.getRecentHits,
    path.basename(LOG_FILE),
  );
  */

  // File logger and Dashboard Broadcast (every 250ms for smooth UI)
  setInterval(async () => {
    const vSnap = getVisionSnapshot(bot);
    const sounds = hearing.getRecentSounds(1000);
    const phys = physiology.getPhysiologyState();
    
    logSensorSnapshot({
      vision:         vSnap,
      sounds:         sounds,
      hits:           touch.getRecentHits(5000),
      proprioception: muscles.getProprioception(),
      physiology:     phys,
      timeOfDay:      bot.time ? bot.time.timeOfDay : 0,
      health:         bot.health,
      food:           bot.food,
    });
    
    // GUI Broadcast
    const dialogue = await require('./src/brain/mind').getDialogue(30);
    const bLog = executor.getRecentScripts();
    const nervSys = require('./src/brain/nervous_system');
    const plan = nervSys.getLongTermPlan();
    const goalQueue = nervSys.getFullPlan();
    const currentGoal = await require('./src/brain/mind').getCurrentGoal();
    
    broadcastState({
      physiology: phys,
      vision: {
        entities: vSnap.entities.slice(0, 15),
        blocks: vSnap.blocks.slice(0, 15)
      },
      hearing: sounds,
      thoughts: dialogue,
      action: bLog.length > 0 ? bLog[bLog.length - 1] : 'Idle',
      plan: plan,
      currentGoal: currentGoal || plan,
      goalQueue: goalQueue || [],
      llmTelemetry: getTelemetry(),
    });
  }, 250);

  // Hot-path sensory tick: 100ms
  setInterval(() => {
    const inventoryItems = bot.inventory.items().map(i => `${i.count}x ${i.name}`);
    const snapshot = {
      vision:         getVisionSnapshot(bot),
      proprioception: muscles.getProprioception(),
      physiology:     physiology.getPhysiologyState(),
      timeOfDay:      bot.time ? bot.time.timeOfDay : 0,
      health:         bot.health,
      food:           bot.food,
      isRaining:      bot.isRaining,
      inWater:        bot.entity?.isInWater ?? false,
      oxygen:         bot.oxygenLevel ?? 20,
      biome:          bot.entity?.position ? (bot.blockAt(bot.entity.position)?.biome?.name || 'unknown') : 'unknown',
      inventory:      inventoryItems.length > 0 ? inventoryItems : ['empty']
    };
    processSensoryInput(bot, snapshot, touch.getRecentHits(1000));
  }, 100);

  bot.on('death', () => {
    const inventoryItems = bot.inventory.items().map(i => `${i.count}x ${i.name}`);
    const snapshot = {
      vision: getVisionSnapshot(bot),
      health: 0,
      food: bot.food,
      inventory: inventoryItems,
      physiology: physiology.getPhysiologyState(),
    };
    require('./src/brain/memory').rememberExperience(
      `I died. My inventory was: ${inventoryItems.join(', ') || 'empty'}.`,
      { type: 'death', snapshot, hits: touch.getRecentHits(5000) }
    ).catch(() => {});
  });
});

