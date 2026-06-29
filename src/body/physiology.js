/**
 * physiology.js
 * Manages the bot's internal biological drives: Pain and Dopamine.
 */

let painLevel = 0.0;     // 0 to 100
let dopamineLevel = 50.0; // 0 to 100 (starts at baseline)
let stressLevel = 0.0;   // 0 to 100
let adrenaline = 0.0;    // 0 to 100 (spikes in combat/fear)
let serotonin = 50.0;    // 0 to 100 (general mood, heals slowly)
let melatonin = 0.0;     // 0 to 100 (sleepiness)

function clamp(val) {
  return Math.max(0.0, Math.min(100.0, val));
}

function attach(bot) {
  // Natural decay loop (every 1 second)
  setInterval(() => {
    // Pain slowly heals
    painLevel = clamp(painLevel - 1.0);
    // Stress heals much slower
    stressLevel = clamp(stressLevel - 0.25);
    // Adrenaline fades quickly
    adrenaline = clamp(adrenaline - 2.0);
    // Melatonin increases slowly over time
    melatonin = clamp(melatonin + 0.1);
    
    // Dopamine drifts back to baseline (50)
    if (dopamineLevel > 50.0) {
      dopamineLevel = clamp(dopamineLevel - 0.5);
    } else if (dopamineLevel < 50.0) {
      dopamineLevel = clamp(dopamineLevel + 0.5);
    }

    // Serotonin drifts to baseline (50)
    if (serotonin > 50.0) {
      serotonin = clamp(serotonin - 0.1);
    } else if (serotonin < 50.0) {
      serotonin = clamp(serotonin + 0.1);
    }
  }, 1000);

  // Pain events
  bot.on('entityHurt', (entity) => {
    if (entity === bot.entity) {
      // Spike pain significantly based on getting hurt
      painLevel = clamp(painLevel + 25.0);
      stressLevel = clamp(stressLevel + 40.0);
      adrenaline = clamp(adrenaline + 60.0);
      serotonin = clamp(serotonin - 10.0);
    }
  });

  bot.on('death', () => {
    painLevel = 100.0;
    stressLevel = 100.0;
    adrenaline = 100.0;
    serotonin = 0.0;
    dopamineLevel = 0.0;
  });

  // Dopamine events
  bot.on('playerCollect', (collector, collected) => {
    if (collector === bot.entity) {
      dopamineLevel = clamp(dopamineLevel + 5.0);
    }
  });

  bot.on('entityEat', (entity) => {
    if (entity === bot.entity) {
      dopamineLevel = clamp(dopamineLevel + 15.0);
      painLevel = clamp(painLevel - 10.0);
      stressLevel = clamp(stressLevel - 5.0);
      serotonin = clamp(serotonin + 15.0);
    }
  });
}

// Allow nervous system to manually modify hormones
function addStress(amount) {
  stressLevel = clamp(stressLevel + amount);
}

function addDopamine(amount) {
  dopamineLevel = clamp(dopamineLevel + amount);
  if (amount > 0) serotonin = clamp(serotonin + amount * 0.5);
}

function getPhysiologyState() {
  return {
    pain: parseFloat(painLevel.toFixed(1)),
    dopamine: parseFloat(dopamineLevel.toFixed(1)),
    stress: parseFloat(stressLevel.toFixed(1)),
    adrenaline: parseFloat(adrenaline.toFixed(1)),
    serotonin: parseFloat(serotonin.toFixed(1)),
    melatonin: parseFloat(melatonin.toFixed(1))
  };
}

module.exports = {
  attach,
  getPhysiologyState,
  addStress,
  addDopamine
};
