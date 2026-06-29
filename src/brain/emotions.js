/**
 * Emotion Engine
 * Manages passive, active, and rare emotions.
 */
const fs = require('fs');
const yaml = require('js-yaml');
const path = require('path');

let emotionConfig = {};
try {
  const fileContents = fs.readFileSync(path.join(__dirname, '../../config.yaml'), 'utf8');
  const data = yaml.load(fileContents);
  emotionConfig = data.emotions || {};
} catch (e) {
  console.error('[Emotions] Failed to load config.yaml', e.message);
}

const currentEmotions = {
  passive: { ...emotionConfig.passive },
  active: { ...emotionConfig.active },
  rare: { ...emotionConfig.rare },
};

// Base levels to decay towards
const baseEmotions = {
  passive: { ...emotionConfig.passive },
  active: { ...emotionConfig.active },
  rare: { ...emotionConfig.rare },
};

function clamp(val) {
  return Math.max(0.0, Math.min(1.0, val));
}

/**
 * Natural decay over time (runs on a tick).
 * Passive emotions decay naturally back to base.
 * Active emotions don't decay here (they change on reflection).
 */
function tickDecay() {
  const decayRate = 0.05;
  for (const key in currentEmotions.passive) {
    const base = baseEmotions.passive[key] || 0;
    let val = currentEmotions.passive[key];
    if (val > base) val -= decayRate;
    if (val < base) val += decayRate;
    // Snap to base if close
    if (Math.abs(val - base) < decayRate) val = base;
    currentEmotions.passive[key] = clamp(val);
  }
}

/**
 * Update emotions based on external events.
 */
function triggerEvent(eventType, magnitude = 0.1) {
  switch (eventType) {
    case 'took_damage':
      currentEmotions.passive.fear += magnitude * 2;
      currentEmotions.passive.anger += magnitude;
      // Rare trigger for anxiety
      if (Math.random() < 0.05) currentEmotions.rare.anxiety += 0.2;
      break;
    case 'eat_food':
      currentEmotions.passive.happiness += magnitude;
      currentEmotions.passive.sadness -= magnitude;
      break;
    case 'player_interaction':
      currentEmotions.passive.happiness += magnitude;
      break;
    case 'failed_action':
      currentEmotions.passive.anger += magnitude;
      currentEmotions.passive.sadness += magnitude * 0.5;
      // Rare trigger for depression
      if (Math.random() < 0.02) currentEmotions.rare.depression += 0.1;
      break;
  }
  
  // Clamp all
  for (const key in currentEmotions.passive) {
    currentEmotions.passive[key] = clamp(currentEmotions.passive[key]);
  }
  for (const key in currentEmotions.rare) {
    currentEmotions.rare[key] = clamp(currentEmotions.rare[key]);
  }
}

/**
 * Update active emotions via LLM reflection.
 * @param {Object} reflectionDeltas - e.g. { pride: 0.1, ego: -0.05 }
 */
function reflect(reflectionDeltas) {
  if (!reflectionDeltas) return;
  for (const key in reflectionDeltas) {
    if (currentEmotions.active[key] !== undefined) {
      currentEmotions.active[key] = clamp(currentEmotions.active[key] + reflectionDeltas[key]);
    }
  }
}

function getEmotionSummary() {
  const format = (obj) => Object.entries(obj)
    .filter(([_, v]) => v > 0.1)
    .map(([k, v]) => `${k}:${v.toFixed(2)}`)
    .join(', ');
    
  return `Passive[${format(currentEmotions.passive)}] Active[${format(currentEmotions.active)}] Rare[${format(currentEmotions.rare)}]`;
}

function getEmotions() {
  return currentEmotions;
}

module.exports = {
  tickDecay,
  triggerEvent,
  reflect,
  getEmotionSummary,
  getEmotions
};
