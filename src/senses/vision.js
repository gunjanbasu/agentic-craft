const { Vec3 } = require('vec3');

/**
 * vision.js
 * Scans the world around the bot and returns a snapshot of
 * what it "sees": nearby blocks (with direction/distance/height
 * relative to bot) and nearby entities.
 */

const SCAN_RADIUS = 5; // blocks in each direction

// Cardinal directions from the bot's perspective
const DIRECTIONS = [
  { label: 'North', dx:  0, dz: -1 },
  { label: 'South', dx:  0, dz:  1 },
  { label: 'East',  dx:  1, dz:  0 },
  { label: 'West',  dx: -1, dz:  0 },
];

/**
 * Returns which cardinal compass label the bot is roughly facing.
 * yaw is in radians; mineflayer: 0 = South, π/2 = West, π = North, 3π/2 = East
 */
function facingLabel(yaw) {
  const deg = ((yaw * 180) / Math.PI + 360) % 360;
  if (deg < 45 || deg >= 315) return 'South';
  if (deg < 135) return 'West';
  if (deg < 225) return 'North';
  return 'East';
}

/**
 * Returns the direction label (N/S/E/W/NE/NW/SE/SW) from bot to a target.
 */
function directionTo(botPos, targetPos) {
  const dx = targetPos.x - botPos.x;
  const dz = targetPos.z - botPos.z;

  const angle = Math.atan2(dz, dx) * (180 / Math.PI); // -180 to 180, 0=East
  const norm  = (angle + 360) % 360;

  if (norm >= 337.5 || norm < 22.5)  return 'East';
  if (norm < 67.5)                    return 'South-East';
  if (norm < 112.5)                   return 'South';
  if (norm < 157.5)                   return 'South-West';
  if (norm < 202.5)                   return 'West';
  if (norm < 247.5)                   return 'North-West';
  if (norm < 292.5)                   return 'North';
  return 'North-East';
}

/**
 * Scans SCAN_RADIUS blocks around the bot in a flat square.
 * Returns the 10 closest non-air blocks with position metadata.
 */
function scanNearbyBlocks(bot) {
  if (!bot.entity) return [];

  const pos    = bot.entity.position.floored();
  const result = [];

  for (let dx = -SCAN_RADIUS; dx <= SCAN_RADIUS; dx++) {
    for (let dz = -SCAN_RADIUS; dz <= SCAN_RADIUS; dz++) {
      for (let dy = -SCAN_RADIUS; dy <= SCAN_RADIUS; dy++) {
        const bx = pos.x + dx;
        const by = pos.y + dy;
        const bz = pos.z + dz;

        const block = bot.blockAt(new Vec3(bx, by, bz));
        if (!block || block.name === 'air' || block.name === 'cave_air' || block.name === 'void_air') continue;
        
        // Anti-XRay: Check if the block is exposed to air (visible on the surface)
        let isVisible = false;
        const offsets = [[0,1,0], [0,-1,0], [1,0,0], [-1,0,0], [0,0,1], [0,0,-1]];
        for (const [ox, oy, oz] of offsets) {
            const neighbor = bot.blockAt(new Vec3(bx + ox, by + oy, bz + oz));
            if (!neighbor || neighbor.transparent || neighbor.name.includes('air') || neighbor.name.includes('water')) {
                isVisible = true;
                break;
            }
        }
        if (!isVisible) continue;

        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const dir      = directionTo(pos, { x: bx, z: bz });
        const heightDiff = by - pos.y; // positive = above, negative = below

        result.push({
          name:     block.name,
          distance: parseFloat(distance.toFixed(2)),
          direction: dir,
          height:   heightDiff,
          light:    block.light !== undefined ? block.light : '?',
          pos:      { x: bx, y: by, z: bz },
        });
      }
    }
  }

  // Return the closest instance of each unique block type, up to 20 types
  const uniqueBlocks = [];
  const seen = new Set();
  
  const sorted = result.sort((a, b) => a.distance - b.distance);
  for (const block of sorted) {
      if (!seen.has(block.name)) {
          seen.add(block.name);
          uniqueBlocks.push(block);
          if (uniqueBlocks.length >= 20) break;
      }
  }
  return uniqueBlocks;
}

/**
 * Scans up to 32 blocks (approx 2 chunks) and includes Line-Of-Sight calculations.
 */
function scanNearbyEntities(bot) {
  if (!bot.entity) return [];
  const pos = bot.entity.position;
  const result = [];
  const MAX_SIGHT_DISTANCE = 32;

  for (const [id, entity] of Object.entries(bot.entities)) {
    if (!entity.position || entity === bot.entity) continue;

    const distance = entity.position.distanceTo(pos);
    if (distance > MAX_SIGHT_DISTANCE) continue;

    // True player-like awareness: Can we actually see them?
    const eyePosition = bot.entity.position.offset(0, bot.entity.height, 0);
    const targetCenter = entity.position.offset(0, (entity.height || 1.8) / 2, 0);
    const vector = targetCenter.minus(eyePosition);
    const dir = vector.normalize();
    
    // Raycast against solid blocks
    const hitBlock = bot.world.raycast(eyePosition, dir, distance, (b) => {
      return b && b.name !== 'air' && b.name !== 'cave_air' && b.name !== 'void_air' && b.name !== 'water';
    });

    const hasLOS = hitBlock === null; // If null, the ray hit nothing solid

    const droppedItem = typeof entity.getDroppedItem === 'function' ? entity.getDroppedItem() : null;
    const entityName = droppedItem
      ? `${droppedItem.count}x ${droppedItem.name}`
      : (entity.username || entity.name || entity.displayName || entity.type);

    result.push({
      type: entity.type,
      name: entityName,
      kind: droppedItem ? 'dropped_item' : entity.type,
      itemName: droppedItem?.name || null,
      itemCount: droppedItem?.count || null,
      distance: parseFloat(distance.toFixed(2)),
      direction: directionTo(pos, entity.position),
      height: parseFloat((entity.position.y - pos.y).toFixed(2)),
      visible: hasLOS
    });
  }

  return result.sort((a, b) => a.distance - b.distance);
}

/**
 * Casts a grid of rays in a 30-degree cone in front of the bot's face.
 * Max distance 48 blocks (3 chunks). Returns the visible surface blocks.
 */
function scanRaycastCone(bot) {
  if (!bot.entity) return [];

  const RAY_RANGE = 48; // 3 chunks
  const FOV_DEGREES = 30;
  const GRID_SIZE = 5; // 5x5 grid of rays

  const centerYaw = bot.entity.yaw;
  const centerPitch = bot.entity.pitch;
  
  const eyePosition = bot.entity.position.offset(0, bot.entity.height, 0);
  const blocksFound = new Map(); // Use map to deduplicate by position

  const halfFov = FOV_DEGREES / 2;
  const step = FOV_DEGREES / (GRID_SIZE - 1);

  for (let yawOffsetDeg = -halfFov; yawOffsetDeg <= halfFov; yawOffsetDeg += step) {
    for (let pitchOffsetDeg = -halfFov; pitchOffsetDeg <= halfFov; pitchOffsetDeg += step) {
      const yaw = centerYaw + (yawOffsetDeg * Math.PI / 180);
      const pitch = centerPitch + (pitchOffsetDeg * Math.PI / 180);

      const dir = new Vec3(
        -Math.sin(yaw) * Math.cos(pitch),
        Math.sin(pitch),
        -Math.cos(yaw) * Math.cos(pitch)
      );

      // Raycast using block filter to ignore air/water/fluids
      const block = bot.world.raycast(eyePosition, dir, RAY_RANGE, (b) => {
        return b && b.name !== 'air' && b.name !== 'cave_air' && b.name !== 'void_air' && b.name !== 'water';
      });

      if (block) {
        const key = `${block.position.x},${block.position.y},${block.position.z}`;
        if (!blocksFound.has(key)) {
          const dist = block.position.distanceTo(bot.entity.position);
          const heightDiff = block.position.y - bot.entity.position.y;
          blocksFound.set(key, {
            name: block.name,
            distance: parseFloat(dist.toFixed(2)),
            direction: directionTo(bot.entity.position, block.position),
            height: parseFloat(heightDiff.toFixed(2)),
            pos: { x: block.position.x, y: block.position.y, z: block.position.z }
          });
        }
      }
    }
  }

  // Convert to array and sort by distance
  return Array.from(blocksFound.values()).sort((a, b) => a.distance - b.distance);
}

/**
 * Returns a snapshot of the bot's visual field.
 */
function getVisionSnapshot(bot) {
  if (!bot.entity) return { facing: 'N/A', blocks: [], entities: [] };

  return {
    facing:   facingLabel(bot.entity.yaw),
    pos: {
      x: parseFloat(bot.entity.position.x.toFixed(2)),
      y: parseFloat(bot.entity.position.y.toFixed(2)),
      z: parseFloat(bot.entity.position.z.toFixed(2)),
    },
    blocks:   scanRaycastCone(bot),
    entities: scanNearbyEntities(bot),
  };
}

module.exports = { getVisionSnapshot };
