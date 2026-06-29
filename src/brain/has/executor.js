/**
 * executor.js
 * The core runtime for the Hierarchical Action Script (HAS) system.
 * Loads JSON scripts, parses them, and executes them step-by-step.
 */

const fs = require('fs');
const path = require('path');
const chalk = require('chalk');
const feedback = require('./feedback');
const muscles = require('../../body/muscles'); // Legacy bindings for nano operations
const memory = require('../memory');

let botRef = null;
const scriptRegistry = new Map();
let isExecuting = false;
let abortFlag = false;

function interrupt() {
  abortFlag = true;
}

function init(bot) {
  botRef = bot;
  feedback.init(bot);
  loadAllScripts();
}

function loadAllScripts() {
  scriptRegistry.clear();
  
  const dirsToLoad = [
    path.join(__dirname, 'core', 'nano'),
    path.join(__dirname, 'core', 'micro'),
    path.join(__dirname, 'core', 'macro'),
    path.join(__dirname, 'sandbox', 'micro'),
    path.join(__dirname, 'sandbox', 'macro')
  ];

  for (const dir of dirsToLoad) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
    for (const file of files) {
      try {
        const content = fs.readFileSync(path.join(dir, file), 'utf8');
        const script = JSON.parse(content);
        if (script.name) {
          scriptRegistry.set(script.name, script);
        }
      } catch (err) {
        console.error(chalk.red(`[Executor] Failed to load script ${file}: ${err.message}`));
      }
    }
  }
  console.log(chalk.green(`[Executor] Loaded ${scriptRegistry.size} HAS scripts.`));
}

function getAvailableScripts() {
  const result = [];
  for (const [name, script] of scriptRegistry.entries()) {
    result.push({ name, layer: script.layer, description: script.description });
  }
  return result;
}

function isBusy() {
  return isExecuting || muscles.isActionLocked();
}

async function executeScript(scriptName, params = {}) {
  if (!scriptRegistry.has(scriptName)) {
    console.error(chalk.red(`[Executor] Script not found: ${scriptName}`));
    return { ok: false, detail: `Script ${scriptName} not found` };
  }

  isExecuting = true;
  const script = scriptRegistry.get(scriptName);
  console.log(chalk.cyan(`[Executor] Starting ${script.layer} script: ${scriptName}`));
  
  recentScripts.push(scriptName);
  if (recentScripts.length > 5) recentScripts.shift();
  if (params && params.target) lastTarget = params.target;

  const snapBefore = feedback.getSnapshot();
  let scriptSuccess = true;
  let customDetail = null;

  try {
    let stepIndex = 0;
    while (stepIndex < script.steps.length) {
      if (abortFlag) {
        scriptSuccess = false;
        customDetail = 'Aborted by interrupt';
        abortFlag = false; // Reset it for the root
        break;
      }
      
      const step = script.steps[stepIndex];
      const op = step.op;
      
      console.log(chalk.gray(`[Executor] ${scriptName} -> step ${stepIndex}: ${op}`));

      if (op === 'RUN_NANO' || op === 'RUN_MICRO') {
        const subResult = await executeScript(step.script, resolveParams(step.params, params));
        if (!subResult.ok) {
           console.log(chalk.yellow(`[Executor] Sub-script ${step.script} failed.`));
           // If a sub-script fails and there's no explicit handling, we abort
           scriptSuccess = false;
           customDetail = `Sub-script ${step.script} failed`;
           break;
        }
      } else if (op === 'FEEDBACK_GATE') {
        const gatePassed = feedback.evaluateGate(step.check);
        if (!gatePassed) {
          console.log(chalk.yellow(`[Executor] Gate failed: ${step.check}`));
          if (step.on_fail === 'ABORT') {
            scriptSuccess = false;
            customDetail = `Gate failed: ${step.check}`;
            break;
          } else if (step.on_fail && step.on_fail.startsWith('RETRY_STEP_')) {
             const targetStep = parseInt(step.on_fail.replace('RETRY_STEP_', ''), 10);
             console.log(chalk.yellow(`[Executor] Retrying from step ${targetStep}`));
             stepIndex = targetStep;
             continue; // Skip the increment
          } else {
             // Default to abort if unhandled
             scriptSuccess = false;
             customDetail = `Gate failed (default abort): ${step.check}`;
             break;
          }
        }
      } else {
        // Nano execution mappings to existing legacy/muscle bindings
        const resolvedParams = resolveParams(step.params, params);
        const nanoResult = await runNanoOp(step, resolvedParams);
        if (!nanoResult) {
           scriptSuccess = false;
           customDetail = `Nano op ${op} failed`;
           break;
        }
      }
      
      stepIndex++;
    }
  } catch (err) {
    console.error(chalk.red(`[Executor] Error in ${scriptName}:`, err));
    scriptSuccess = false;
    customDetail = err.message;
  } finally {
    isExecuting = false;
  }

  const snapAfter = feedback.getSnapshot();
  const result = feedback.compareSnapshots(scriptName, snapBefore, snapAfter, scriptSuccess ? 'ok' : customDetail);
  
  if (scriptSuccess) {
    console.log(chalk.green(`[Executor] ✅ Finished ${scriptName}: ${result.detail}`));
  } else {
    console.log(chalk.red(`[Executor] ❌ Failed ${scriptName}: ${result.detail}`));
  }

  // Episodic Memory Logging for Macros/Micros
  if (script.layer === 'macro' || script.layer === 'micro') {
    const actionState = scriptSuccess ? 'completed' : 'failed';
    memory.rememberIncident(
      script.description || scriptName,
      actionState,
      scriptName,
      result.detail,
      snapAfter
    ).catch(() => {});
  }

  return result;
}

function resolveParams(stepParams, parentParams) {
  if (!stepParams) return {};
  const resolved = {};
  for (const [k, v] of Object.entries(stepParams)) {
    if (typeof v === 'string' && v.startsWith('$')) {
      resolved[k] = parentParams[v.substring(1)];
    } else {
      resolved[k] = v;
    }
  }
  return resolved;
}

// Map logical nano ops to the physical mineflayer/muscle API
async function runNanoOp(step, params) {
  if (!botRef) return false;
  
  const resolveTarget = (t) => {
    if (!t) return null;
    if (t === 'any_log') return ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'dark_oak_log', 'acacia_log', 'cherry_log', 'mangrove_log'];
    if (t === 'any_leaves') return ['oak_leaves', 'birch_leaves', 'spruce_leaves'];
    if (t === 'any_planks') return ['oak_planks', 'birch_planks', 'spruce_planks', 'jungle_planks', 'dark_oak_planks', 'acacia_planks'];
    if (t === 'iron_ore') return ['iron_ore', 'deepslate_iron_ore', 'raw_iron_block', 'iron_block'];
    if (t === 'coal_ore') return ['coal_ore', 'deepslate_coal_ore', 'coal_block'];
    if (t === 'copper_ore') return ['copper_ore', 'deepslate_copper_ore', 'raw_copper_block'];
    if (t === 'gold_ore') return ['gold_ore', 'deepslate_gold_ore', 'raw_gold_block'];
    if (t === 'diamond_ore') return ['diamond_ore', 'deepslate_diamond_ore'];
    if (t === 'lapis_ore') return ['lapis_ore', 'deepslate_lapis_ore'];
    if (t === 'redstone_ore') return ['redstone_ore', 'deepslate_redstone_ore'];
    return [t];
  };

  const resolveSpatialBlock = (targetStr) => {
    if (!targetStr || typeof targetStr !== 'string' || !targetStr.startsWith('@')) return null;
    const parts = targetStr.split(':');
    const type = parts[0];
    const playerName = parts[1];
    if (!playerName) return null;
    
    const entity = Object.values(botRef.entities).find(e => e.username === playerName || e.name === playerName);
    if (!entity || !entity.position) return null;

    if (type === '@beneath') {
        return botRef.blockAt(entity.position.offset(0, -1, 0));
    } else if (type === '@feet') {
        return botRef.blockAt(entity.position);
    } else if (type === '@look') {
        // Approximate the block they are looking at by raytracing in the direction of their yaw/pitch
        const yaw = entity.yaw;
        const pitch = entity.pitch;
        const x = -Math.sin(yaw) * Math.cos(pitch);
        const y = Math.sin(pitch);
        const z = -Math.cos(yaw) * Math.cos(pitch);
        
        let dist = 1.0;
        let block = null;
        for (let i = 0; i < 5; i++) {
            const pos = entity.position.offset(0, 1.62, 0).offset(x * dist, y * dist, z * dist);
            block = botRef.blockAt(pos);
            if (block && block.name !== 'air' && block.name !== 'cave_air') {
                return block;
            }
            dist += 1.0;
        }
        return null;
    }
    return null;
  };

  const isExposed = (block) => {
      if (!block || !block.position) return false;
      if (botRef.canSeeBlock(block)) return true;
      
      // Fallback: if we can't 'see' it via raycast but it's very close and exposed to air (e.g. around a corner)
      if (block.position.distanceTo(botRef.entity.position) > 5) return false;

      const offsets = [[0,1,0], [0,-1,0], [1,0,0], [-1,0,0], [0,0,1], [0,0,-1]];
      for (const [ox, oy, oz] of offsets) {
          try {
             const neighbor = botRef.blockAt(block.position.offset(ox, oy, oz));
             if (!neighbor || neighbor.transparent || neighbor.name.includes('air') || neighbor.name.includes('water')) return true;
          } catch(e) {}
      }
      return false;
  };

  try {
    switch(step.op) {
      case 'LOOK_AT': {
        if (!params.target) return false;
        let block = resolveSpatialBlock(params.target);
        if (!block) {
            const targetNames = resolveTarget(params.target);
            const targetIds = targetNames.map(n => botRef.registry.blocksByName[n]?.id).filter(id => id !== undefined);
            console.log(`[DEBUG] LOOK_AT params.target=${params.target}, targetNames=${targetNames}, targetIds=${targetIds}`);
            if (targetIds.length > 0) {
                const positions = botRef.findBlocks({ matching: targetIds, maxDistance: 32, count: 50 });
                console.log(`[DEBUG] LOOK_AT Octree found ${positions.length} matching blocks.`);
                for (const pos of positions) {
                    const b = botRef.blockAt(pos);
                    if (b && isExposed(b)) {
                        block = b;
                        break;
                    }
                }
                console.log(`[DEBUG] LOOK_AT block found: ${!!block}`);
            }
        }
        if (!block) {
          console.log(chalk.yellow(`[Executor] LOOK_AT failed: could not find ${params.target}`));
          return false;
        }
        await botRef.lookAt(block.position.offset(0.5, 0.5, 0.5), true);
        return true;
      }
        
      case 'HOLD_LEFT_CLICK': {
        if (!params.target) return false;
        
        let blockToMine = resolveSpatialBlock(params.target);
        
        if (!blockToMine) {
            const mineNames = resolveTarget(params.target);
            const mineIds = mineNames.map(n => botRef.registry.blocksByName[n]?.id).filter(id => id);
            if (mineIds.length > 0) {
                const positions = botRef.findBlocks({ matching: mineIds, maxDistance: 32, count: 50 });
                console.log(`[DEBUG] HOLD_LEFT_CLICK Octree found ${positions.length} matching blocks.`);
                for (const pos of positions) {
                    const b = botRef.blockAt(pos);
                    if (b && isExposed(b)) {
                        blockToMine = b;
                        break;
                    }
                }
                console.log(`[DEBUG] HOLD_LEFT_CLICK blockToMine found: ${!!blockToMine}`);
            }
        }

        if (!blockToMine) {
          console.log(chalk.yellow(`[Executor] HOLD_LEFT_CLICK failed: could not reach ${params.target}`));
          return false;
        }
        if (muscles && muscles.mineBlockAt) {
          const mineResult = await muscles.mineBlockAt(blockToMine.position);
          if (mineResult.ok) {
             const spatial = require('../spatial_memory');
             spatial.logBrokenBlock(blockToMine.name, blockToMine.position);
          }
          return mineResult.ok;
        }
        return false;
      }

      case 'PLACE_BLOCK': {
        if (!params.target || !params.block) return false;
        const item = botRef.inventory.items().find(i => i.name === params.block);
        if (!item) return false;
        await botRef.equip(item, 'hand');
        
        let targetBlock;
        if (params.target && params.target.startsWith('@')) {
            // Specialized spatial placement
            const spatialBlock = resolveSpatialBlock(params.target);
            if (spatialBlock) targetBlock = spatialBlock;
        }
        
        if (!targetBlock) {
            if (params.target === 'adjacent' || params.target === 'above' || !params.target) {
               const pos = botRef.entity.position.floored();
               let found = null;
               // Search outwards from the bot
               for (let r = 1; r <= 4; r++) {
                   for (let y = -2; y <= 2; y++) {
                       for (let x = -r; x <= r; x++) {
                           for (let z = -r; z <= r; z++) {
                               // Only check the surface of the current radius
                               if (Math.abs(x) !== r && Math.abs(z) !== r) continue;
                               
                               // Avoid bot's bounding box
                               if (Math.abs(x) < 1 && Math.abs(z) < 1 && y >= 0 && y <= 1) continue;
                               
                               const b = botRef.blockAt(pos.offset(x, y, z));
                               const above = botRef.blockAt(pos.offset(x, y + 1, z));
                               if (b && b.name !== 'air' && b.name !== 'cave_air') {
                                   if (above && (above.name === 'air' || above.name === 'cave_air')) {
                                       found = b;
                                       break;
                                   }
                               }
                           }
                           if (found) break;
                       }
                       if (found) break;
                   }
                   if (found) break;
               }
               targetBlock = found;
            } else {
               const targetId = botRef.registry.blocksByName[params.target]?.id;
               if (targetId) {
                 const blocks = botRef.findBlocks({ matching: targetId, maxDistance: 4, count: 1 });
                 if (blocks.length > 0) targetBlock = botRef.blockAt(blocks[0]);
               }
            }
        }
        if (!targetBlock) return false;
        
        try {
           const vec3 = require('vec3');
           await botRef.placeBlock(targetBlock, vec3(0, 1, 0));
           const spatial = require('../spatial_memory');
           spatial.logPlacedBlock(params.block, targetBlock.position.offset(0, 1, 0));
        } catch (err) {
           console.log(chalk.red('[Executor] placeBlock error: ' + err.message));
           return false;
        }
        return true;
      }

      case 'ATTACK_ENTITY': {
        if (!params.target) return false;
        const entity = Object.values(botRef.entities).find(e => e.name === params.target && botRef.entity.position.distanceTo(e.position) < 5);
        if (!entity) return false;
        await botRef.attack(entity);
        return true;
      }

      case 'MOVE_TO_TARGET': {
        if (!params.target) return false;
        
        const entity = Object.values(botRef.entities).find(e => {
            if (e.username === params.target || e.name === params.target) return true;
            if (e.name === 'item' && typeof e.getDroppedItem === 'function') {
                const dropped = e.getDroppedItem();
                if (dropped && dropped.name === params.target) return true;
            }
            return false;
        });
        if (entity && muscles && muscles.pathfindToBlock) {
           await muscles.pathfindToBlock(entity.position);
           return true;
        }
        
        let blockToMove = resolveSpatialBlock(params.target);
        
        if (!blockToMove) {
            const moveNames = resolveTarget(params.target);
            const moveIds = moveNames.map(n => botRef.registry.blocksByName[n]?.id).filter(id => id !== undefined);
            console.log(`[DEBUG] MOVE_TO_TARGET params.target=${params.target}, moveNames=${moveNames}, moveIds=${moveIds}`);
            if (moveIds.length > 0) {
                const positions = botRef.findBlocks({ matching: moveIds, maxDistance: 32, count: 50 });
                console.log(`[DEBUG] Octree found ${positions.length} matching blocks.`);
                for (const pos of positions) {
                    const b = botRef.blockAt(pos);
                    if (b && isExposed(b)) {
                        blockToMove = b;
                        break;
                    }
                }
                console.log(`[DEBUG] blockToMove found: ${!!blockToMove}`);
            } else {
                console.log(`[DEBUG] moveIds is empty!`);
            }
        }
        
        if (!blockToMove) return false;
        if (muscles && muscles.pathfindToBlock) {
           await muscles.pathfindToBlock(blockToMove.position);
        }
        return true;
      }
        
      case 'COLLECT_DROPPED_ITEMS': {
         const radius = params.radius || 10;
         let collectedAny = false;
         let items;
         let loopCount = 0;
         
         do {
             items = Object.values(botRef.entities).filter(e => e.name === 'item' && botRef.entity.position.distanceTo(e.position) <= radius);
             if (items.length > 0) {
                 const target = items.sort((a, b) => botRef.entity.position.distanceTo(a.position) - botRef.entity.position.distanceTo(b.position))[0];
                 if (muscles && muscles.pathfindToBlock) {
                     await muscles.pathfindToBlock(target.position);
                     collectedAny = true;
                     await new Promise(r => setTimeout(r, 500)); // wait for server to process pickup
                 } else {
                     break;
                 }
             }
             loopCount++;
         } while (items.length > 0 && loopCount < 5);
         
         return true;
      }
        
      case 'EXPLORE_DIRECTION':
        if (muscles && muscles.moveDirection) {
           await muscles.moveDirection('forward', step.duration || 2000);
        }
        return true;
        
      case 'OPEN_INVENTORY':
        await new Promise(r => setTimeout(r, 500));
        return true;

      case 'SNEAK':
        if (botRef.setControlState) botRef.setControlState('sneak', true);
        await new Promise(r => setTimeout(r, step.ms || (params.ms || 3000)));
        botRef.setControlState('sneak', false);
        return true;

      case 'SNEAK_TOGGLE_ON':
        if (botRef.setControlState) botRef.setControlState('sneak', true);
        return true;

      case 'SNEAK_TOGGLE_OFF':
        if (botRef.setControlState) botRef.setControlState('sneak', false);
        return true;

      case 'SPRINT': {
        if (botRef.setControlState) {
          botRef.setControlState('sprint', true);
          botRef.setControlState('forward', true);
          await new Promise(r => setTimeout(r, step.ms || (params.ms || 3000)));
          botRef.setControlState('sprint', false);
          botRef.setControlState('forward', false);
        }
        return true;
      }

      case 'JUMP':
        botRef.setControlState('jump', true);
        await new Promise(r => setTimeout(r, 300));
        botRef.setControlState('jump', false);
        return true;

      case 'STOP_MOVING':
        ['forward','back','left','right','sprint','sneak','jump'].forEach(k => botRef.setControlState(k, false));
        return true;

      case 'EAT_FOOD': {
        const foods = botRef.inventory.items().filter(i => botRef.registry.foodsByName[i.name]);
        if (foods.length === 0) return false;
        // Sort by foodPoints descending
        foods.sort((a, b) => botRef.registry.foodsByName[b.name].foodPoints - botRef.registry.foodsByName[a.name].foodPoints);
        const bestFood = foods[0];
        try {
            await botRef.equip(bestFood, 'hand');
            await botRef.consume();
            return true;
        } catch(e) {
            return false;
        }
      }

      case 'EQUIP_ITEM': {
        if (!params.item) return false;
        const item = botRef.inventory.items().find(i => i.name === params.item);
        if (!item) return false;
        await botRef.equip(item, 'hand');
        return true;
      }

      case 'EQUIP_ARMOR': {
        if (!params.item || !params.destination) return false;
        const item = botRef.inventory.items().find(i => i.name === params.item);
        if (!item) return false;
        await botRef.equip(item, params.destination); // destination: 'head', 'torso', 'legs', 'feet'
        return true;
      }

      case 'DROP_ITEM': {
        if (!params.item) return false;
        const item = botRef.inventory.items().find(i => i.name === params.item);
        if (!item) return false;
        await botRef.tossStack(item);
        return true;
      }

      case 'USE_ITEM': {
        // Equips if needed, then activates (e.g., eat food, shoot bow, right-click block)
        if (params.item) {
          const item = botRef.inventory.items().find(i => i.name === params.item);
          if (item) await botRef.equip(item, 'hand');
        }
        
        if (params.target_block) {
          const block = botRef.findBlock({ matching: botRef.registry.blocksByName[params.target_block]?.id, maxDistance: 5 });
          if (block) await botRef.activateBlock(block);
        } else {
          botRef.activateItem();
          await new Promise(r => setTimeout(r, params.ms || 2000)); // wait for eating/using
          botRef.deactivateItem();
        }
        return true;
      }

      case 'INTERACT_ENTITY': {
        if (!params.target) return false;
        const entity = Object.values(botRef.entities).find(e => e.name === params.target && botRef.entity.position.distanceTo(e.position) < 5);
        if (!entity) return false;
        
        if (params.item) {
          const item = botRef.inventory.items().find(i => i.name === params.item);
          if (item) await botRef.equip(item, 'hand');
        }
        
        await botRef.activateEntity(entity);
        return true;
      }

      case 'FOLLOW_ENTITY': {
        if (!params.target) return false;
        const entity = Object.values(botRef.entities).find(e => e.name === params.target || e.username === params.target);
        if (!entity) return false;
        if (muscles && muscles.followEntity) {
           await muscles.followEntity(entity);
        }
        return true;
      }

      case 'CHAT': {
        if (params.message) botRef.chat(params.message);
        return true;
      }

      case 'CRAFT_RECIPE': {
        if (!params.item) throw new Error("params.item is missing");
        const tableId = botRef.registry.blocksByName['crafting_table']?.id;
        let craftingTable = tableId ? botRef.findBlock({ matching: tableId, maxDistance: 5 }) : null;
        
        let recipes = botRef.recipesFor(botRef.registry.itemsByName[params.item]?.id, null, 1, craftingTable);
        
        // Auto-place crafting table if needed and available in inventory
        if ((!recipes || recipes.length === 0) && !craftingTable) {
            const tableItem = botRef.inventory.items().find(i => i.name === 'crafting_table');
            if (tableItem) {
                console.log(chalk.cyan(`[Executor] CRAFT_RECIPE: Placing crafting table from inventory.`));
                await botRef.equip(tableItem, 'hand');
                const targetBlock = botRef.findBlock({ matching: (b) => b.name !== 'air' && b.name !== 'cave_air', maxDistance: 4 });
                if (targetBlock) {
                    try {
                        const vec3 = require('vec3');
                        await botRef.placeBlock(targetBlock, vec3(0, 1, 0));
                        await new Promise(r => setTimeout(r, 200));
                        craftingTable = botRef.findBlock({ matching: tableId, maxDistance: 5 });
                        recipes = botRef.recipesFor(botRef.registry.itemsByName[params.item]?.id, null, 1, craftingTable);
                    } catch (err) {
                        console.log(chalk.yellow(`[Executor] CRAFT_RECIPE: Failed to place table automatically: ${err.message}`));
                    }
                }
            }
        }

        if (!recipes || recipes.length === 0) {
            if (!craftingTable) {
                throw new Error(`No recipe found for ${params.item} (Is a crafting table required but missing nearby?)`);
            } else {
                throw new Error(`No recipe found for ${params.item} with the available ingredients.`);
            }
        }
        await botRef.craft(recipes[0], 1, craftingTable);
        return true;
      }
        
      case 'SMELT_ITEM': {
        const furnaceBlock = botRef.findBlock({ matching: botRef.registry.blocksByName['furnace']?.id, maxDistance: 5 });
        if (!furnaceBlock) return false;
        try {
            const furnace = await botRef.openFurnace(furnaceBlock);
            const count = params.count || 1;
            if (params.fuel) {
                const fId = botRef.registry.itemsByName[params.fuel]?.id;
                if (fId) await furnace.putFuel(fId, null, count).catch(()=>{});
            }
            if (params.item) {
                const iId = botRef.registry.itemsByName[params.item]?.id;
                if (iId) await furnace.putInput(iId, null, count).catch(()=>{});
            }
            // Wait 11 seconds per item to smelt
            await new Promise(r => setTimeout(r, 11000 * count));
            await furnace.takeOutput().catch(()=>{});
            furnace.close();
            
            try {
                const { rememberExperience } = require('../memory');
                await rememberExperience(`Smelted ${count}x ${params.item || 'items'} using ${params.fuel || 'fuel'} in furnace at [X:${furnaceBlock.position.x} Y:${furnaceBlock.position.y} Z:${furnaceBlock.position.z}]`, { type: 'action', tags: ['smelt'] });
            } catch(e) {}
            return true;
        } catch(e) {
            return false;
        }
      }

      case 'SLEEP': {
        const bedBlock = botRef.findBlock({ matching: b => b.name.includes('bed'), maxDistance: 5 });
        if (!bedBlock) return false;
        try {
            await botRef.sleep(bedBlock);
            return true;
        } catch (e) {
            return false;
        }
      }

      case 'STORE_ITEM': {
        const chestBlock = botRef.findBlock({ matching: botRef.registry.blocksByName['chest']?.id, maxDistance: 5 });
        if (!chestBlock) return false;
        try {
            const chest = await botRef.openContainer(chestBlock);
            const itemId = botRef.registry.itemsByName[params.item]?.id;
            if (itemId) await chest.deposit(itemId, null, params.count || 1);
            chest.close();
            return true;
        } catch (e) { return false; }
      }
      
      case 'TAKE_ITEM': {
        const chestBlock = botRef.findBlock({ matching: botRef.registry.blocksByName['chest']?.id, maxDistance: 5 });
        if (!chestBlock) return false;
        try {
            const chest = await botRef.openContainer(chestBlock);
            const itemId = botRef.registry.itemsByName[params.item]?.id;
            if (itemId) await chest.withdraw(itemId, null, params.count || 1);
            chest.close();
            return true;
        } catch (e) { return false; }
      }

      case 'WAIT':
        await new Promise(r => setTimeout(r, step.ms || 1000));
        return true;
        
      default:
        console.log(chalk.red(`[Executor] Unknown NANO OP: ${step.op}`));
        return false;
    }
  } catch (err) {
    console.log(chalk.red(`[Executor] Nano OP ${step.op} failed: ${err.message}`));
    return false;
  }
}
// -- Tracking ---------------------------------------------------------------
const recentScripts = [];
let lastTarget = null;

function getRecentScripts() {
  return recentScripts;
}

function getLastActionTarget() {
  return lastTarget;
}

// ---------------------------------------------------------------------------
module.exports = {
  init,
  loadAllScripts,
  executeScript,
  getAvailableScripts,
  isBusy,
  getRecentScripts,
  getLastActionTarget,
  interrupt
};
