const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const defaults = {
  brain: {
    instinct_delay_ms: 100,
    cycle_breath_ms: 350,
    deep_gut_ms: 25000,
    heavy_reasoning_cooldown: 6000,
  },
  weights: {
    aggression: 0.5,
    curiosity: 0.8,
    fear: 0.4,
    chattiness: 0.7,
  },
};

let config = { ...defaults };

try {
  const raw = fs.readFileSync(path.join(__dirname, '../config.yaml'), 'utf8');
  const loaded = yaml.load(raw) || {};
  config = {
    brain: { ...defaults.brain, ...(loaded.brain || {}) },
    weights: { ...defaults.weights, ...(loaded.weights || {}) },
  };
} catch (_) {
  // config.yaml optional
}

function getConfig() {
  return config;
}

module.exports = { getConfig };
