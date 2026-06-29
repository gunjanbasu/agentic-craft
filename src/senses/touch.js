/**
 * touch.js
 * Detects when the bot is hit / punched.
 * Figures out the attacker and what side the hit came from.
 */

const MAX_BUFFER = 10;
const recentHits = [];

/**
 * Converts an angle (radians) difference between bot yaw and
 * attacker direction into a human-readable relative direction.
 *
 * Mineflayer yaw: 0 = South, π/2 = West, π = North, -π/2 = East
 * We want to express "from behind", "from the left", etc.
 */
function relativeSide(botYaw, attackerPos, botPos) {
  // Angle from bot to attacker (world space)
  const dz = attackerPos.z - botPos.z;
  const dx = attackerPos.x - botPos.x;
  const worldAngle = Math.atan2(dz, dx); // radians, 0=East

  // Bot's facing direction in world space
  // mineflayer yaw 0=South → world angle π/2 (since South is +z)
  const botWorldAngle = botYaw + Math.PI / 2; // rough conversion

  // Relative angle (attacker relative to where bot is looking)
  let rel = worldAngle - botWorldAngle;
  // Normalize to [-π, π]
  while (rel >  Math.PI) rel -= 2 * Math.PI;
  while (rel < -Math.PI) rel += 2 * Math.PI;

  const deg = rel * (180 / Math.PI);

  if (deg > -30  && deg <= 30)   return 'Front';
  if (deg > 30   && deg <= 90)   return 'Front-Right';
  if (deg > 90   && deg <= 150)  return 'Back-Right';
  if (deg > 150  || deg <= -150) return 'Behind';
  if (deg > -150 && deg <= -90)  return 'Back-Left';
  return 'Front-Left';
}

function attach(bot, logEvent) {
  bot.on('entityHurt', (entity) => {
    if (entity !== bot.entity) return;

    // Find the closest player (likely the attacker)
    let attacker = null;
    let minDist  = Infinity;

    for (const [, ent] of Object.entries(bot.entities)) {
      if (ent === bot.entity || !ent.position) continue;
      if (ent.type !== 'player' && ent.type !== 'mob') continue;

      const dx = ent.position.x - bot.entity.position.x;
      const dz = ent.position.z - bot.entity.position.z;
      const d  = Math.sqrt(dx * dx + dz * dz);

      if (d < minDist && d < 6) {
        minDist  = d;
        attacker = ent;
      }
    }

    const botPos = bot.entity.position;
    let side     = 'Unknown';
    let attackerName = 'Unknown';

    if (attacker) {
      attackerName = attacker.username || attacker.name || attacker.type;
      side = relativeSide(bot.entity.yaw, attacker.position, botPos);
    }

    const entry = {
      attackerName,
      side,
      health:    bot.health,
      ts:        Date.now(),
    };

    recentHits.push(entry);
    if (recentHits.length > MAX_BUFFER) recentHits.shift();

    logEvent('HIT', `Hit by ${attackerName} from ${side} | HP: ${bot.health ?? '?'}`, entry);
  });
}

/**
 * Returns hits in the last `windowMs` milliseconds.
 */
function getRecentHits(windowMs = 5000) {
  const cutoff = Date.now() - windowMs;
  return recentHits.filter(h => h.ts >= cutoff);
}

module.exports = { attach, getRecentHits };
