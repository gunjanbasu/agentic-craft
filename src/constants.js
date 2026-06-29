/** Shared game constants — single source of truth */

const FOOD_NAMES = [
  'bread', 'apple', 'cooked_beef', 'cooked_porkchop', 'carrot',
  'cooked_chicken', 'cooked_mutton', 'beef', 'porkchop', 'mutton', 'chicken',
  'cooked_rabbit', 'baked_potato', 'beetroot', 'sweet_berries', 'melon_slice',
  'golden_apple', 'pumpkin_pie', 'mushroom_stew', 'rabbit_stew', 'suspicious_stew',
  'dried_kelp', 'glow_berries', 'potato', 'carrot',
];

const ANIMAL_NAMES = [
  'cow', 'pig', 'sheep', 'chicken', 'rabbit', 'mooshroom',
  'hoglin', 'goat', 'frog',
];

const HOSTILE_NAMES = [
  'zombie', 'skeleton', 'creeper', 'spider', 'witch', 'phantom',
  'enderman', 'pillager', 'blaze', 'drowned', 'husk', 'stray',
  'slime', 'magma_cube', 'ghast', 'wither_skeleton', 'vindicator',
  'ravager', 'cave_spider', 'silverfish', 'endermite', 'shulker',
];

// Every wood log type in the game — used for alias resolution and world search
const LOG_NAMES = [
  'oak_log', 'birch_log', 'spruce_log', 'jungle_log',
  'dark_oak_log', 'acacia_log', 'mangrove_log', 'cherry_log',
  'bamboo_block', 'crimson_stem', 'warped_stem',
];

// Generic aliases that map a concept to all matching item names
const BLOCK_CONCEPT_MAP = {
  log:   LOG_NAMES,
  wood:  LOG_NAMES,
  tree:  LOG_NAMES,
  stone: ['stone', 'cobblestone', 'deepslate', 'cobbled_deepslate', 'blackstone'],
  ore:   ['iron_ore', 'deepslate_iron_ore', 'gold_ore', 'deepslate_gold_ore',
          'diamond_ore', 'deepslate_diamond_ore', 'coal_ore', 'deepslate_coal_ore',
          'copper_ore', 'deepslate_copper_ore', 'redstone_ore', 'lapis_ore'],
  iron:  ['iron_ore', 'deepslate_iron_ore'],
  coal:  ['coal_ore', 'deepslate_coal_ore'],
  diamond: ['diamond_ore', 'deepslate_diamond_ore'],
  gold:  ['gold_ore', 'deepslate_gold_ore'],
  food:  ['wheat', 'carrot', 'potato', 'beetroot', 'melon', 'pumpkin'],
};

module.exports = { FOOD_NAMES, ANIMAL_NAMES, HOSTILE_NAMES, LOG_NAMES, BLOCK_CONCEPT_MAP };
