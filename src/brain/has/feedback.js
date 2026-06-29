/**
 * feedback.js
 * Evaluates the results of HAS scripts by comparing the state before and after.
 */

let botRef = null;
let recentFeedback = [];

function init(bot) {
  botRef = bot;
}

function getSnapshot() {
  if (!botRef) return { inventory: {}, health: 0, food: 0, position: null };
  
  const inventory = {};
  botRef.inventory.items().forEach(item => {
    inventory[item.name] = (inventory[item.name] || 0) + item.count;
  });

  return {
    inventory,
    health: botRef.health,
    food: botRef.food,
    position: botRef.entity ? botRef.entity.position.clone() : null
  };
}

function compareSnapshots(scriptName, before, after, customDetail = null) {
  const gained = {};
  const lost = {};

  // Check what was gained
  for (const [item, count] of Object.entries(after.inventory)) {
    const beforeCount = before.inventory[item] || 0;
    if (count > beforeCount) {
      gained[item] = count - beforeCount;
    }
  }

  // Check what was lost
  for (const [item, count] of Object.entries(before.inventory)) {
    const afterCount = after.inventory[item] || 0;
    if (count > afterCount) {
      lost[item] = count - afterCount;
    } else if (!after.inventory[item]) {
      lost[item] = count;
    }
  }

  const result = {
    script: scriptName,
    ok: customDetail === 'ok' || Object.keys(gained).length > 0,
    before,
    after,
    delta: { gained, lost },
    detail: customDetail || generateDetail(gained, lost),
    ts: Date.now()
  };

  recentFeedback.push(result);
  if (recentFeedback.length > 20) recentFeedback.shift();

  return result;
}

function generateDetail(gained, lost) {
  const gainedStr = Object.entries(gained).map(([item, count]) => `+${count} ${item}`).join(', ');
  const lostStr = Object.entries(lost).map(([item, count]) => `-${count} ${item}`).join(', ');
  
  if (gainedStr && lostStr) return `${gainedStr} | ${lostStr}`;
  if (gainedStr) return gainedStr;
  if (lostStr) return lostStr;
  return 'No inventory changes';
}

function getRecentFeedback() {
  return recentFeedback;
}

/**
 * Checks a FEEDBACK_GATE condition against the current snapshot.
 * Condition format examples: "inventory_contains(oak_planks, 4)"
 */
function evaluateGate(condition) {
  const snap = getSnapshot();
  
  const invMatch = condition.match(/inventory_contains\(([^,]+)(?:,\s*(\d+))?\)/);
  if (invMatch) {
    const item = invMatch[1].trim();
    const requiredCount = invMatch[2] ? parseInt(invMatch[2], 10) : 1;
    
    // Concept matching (e.g. "any_log")
    if (item === 'any_log') {
      const logCount = Object.entries(snap.inventory)
        .filter(([name]) => name.endsWith('_log') || name === 'log')
        .reduce((sum, [_, count]) => sum + count, 0);
      return logCount >= requiredCount;
    }
    
    const actualCount = snap.inventory[item] || 0;
    return actualCount >= requiredCount;
  }

  // Add more conditions here as needed (e.g., block_gone, crafting_table_nearby)
  console.log(`[Feedback] Unrecognized gate condition: ${condition}`);
  return true; // Default to true if we don't understand it, so it doesn't block
}

module.exports = {
  init,
  getSnapshot,
  compareSnapshots,
  getRecentFeedback,
  evaluateGate
};
