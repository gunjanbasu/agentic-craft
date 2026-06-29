/**
 * hearing.js
 * Captures sound events the bot receives from the server
 * and stores a short rolling buffer of recent sounds.
 */

const MAX_BUFFER = 20; // keep the last 20 sounds

const recentSounds = [];

function attach(bot, logEvent) {
  // soundEffectHeard fires for named sound effects (step, hurt, break, etc.)
  bot.on('soundEffectHeard', (soundName, position, volume, pitch) => {
    if (!bot.entity) return;

    const dx = position.x - bot.entity.position.x;
    const dy = position.y - bot.entity.position.y;
    const dz = position.z - bot.entity.position.z;
    const distance = parseFloat(Math.sqrt(dx * dx + dy * dy + dz * dz).toFixed(2));

    const entry = {
      sound:     soundName,
      distance,
      volume:    parseFloat(volume.toFixed(2)),
      pitch:     parseFloat(pitch.toFixed(2)),
      ts:        Date.now(),
    };

    recentSounds.push(entry);
    if (recentSounds.length > MAX_BUFFER) recentSounds.shift();

    logEvent('SOUND', `Heard: ${soundName} (dist: ${distance}m, vol: ${volume.toFixed(2)})`, entry);
  });

  // namedSoundEffectHeard fires for registry-based sounds (1.19+)
  bot.on('namedSoundEffectHeard', (soundName, position, volume, pitch) => {
    if (!bot.entity) return;

    const dx = position.x - bot.entity.position.x;
    const dy = position.y - bot.entity.position.y;
    const dz = position.z - bot.entity.position.z;
    const distance = parseFloat(Math.sqrt(dx * dx + dy * dy + dz * dz).toFixed(2));

    const entry = {
      sound:     soundName,
      distance,
      volume:    parseFloat(volume.toFixed(2)),
      pitch:     parseFloat(pitch.toFixed(2)),
      ts:        Date.now(),
    };

    recentSounds.push(entry);
    if (recentSounds.length > MAX_BUFFER) recentSounds.shift();

    logEvent('SOUND', `Named sound: ${soundName} (dist: ${distance}m)`, entry);
  });
}

/**
 * Returns sounds heard in the last `windowMs` milliseconds.
 */
function getRecentSounds(windowMs = 1000) {
  const cutoff = Date.now() - windowMs;
  return recentSounds.filter(s => s.ts >= cutoff);
}

module.exports = { attach, getRecentSounds };
