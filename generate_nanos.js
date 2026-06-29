const fs = require('fs');
const path = require('path');

const nanoDir = path.join(__dirname, 'src', 'brain', 'has', 'core', 'nano');
if (!fs.existsSync(nanoDir)) {
  fs.mkdirSync(nanoDir, { recursive: true });
}

// 1. Generic parameterized scripts (Flexible)
const generics = [
  {
    name: "break_block",
    desc: "Break a block. Assumes already looking at it.",
    params: ["target"],
    steps: [{ op: "HOLD_LEFT_CLICK", params: { target: "$target" } }]
  },
  {
    name: "look_at",
    desc: "Look at a specific block type",
    params: ["target"],
    steps: [{ op: "LOOK_AT", params: { target: "$target" } }]
  },
  {
    name: "place_block",
    desc: "Place a block in the world",
    params: ["block", "target"],
    steps: [{ op: "PLACE_BLOCK", params: { block: "$block", target: "$target" } }]
  },
  {
    name: "attack_entity",
    desc: "Attack a specific entity by name",
    params: ["target"],
    steps: [{ op: "ATTACK_ENTITY", params: { target: "$target" } }]
  },
  {
    name: "move_to_target",
    desc: "Move closer to a block or entity target",
    params: ["target"],
    steps: [{ op: "MOVE_TO_TARGET", params: { target: "$target" } }]
  },
  {
    name: "equip_item",
    desc: "Equip an item from inventory to hand",
    params: ["item"],
    steps: [{ op: "EQUIP_ITEM", params: { item: "$item" } }]
  },
  {
    name: "craft_recipe",
    desc: "Craft an item using the inventory grid",
    params: ["item"],
    steps: [{ op: "CRAFT_RECIPE", params: { item: "$item" } }]
  }
];

// 2. Specific explicit scripts (Menu for the LLM)
const commonBlocks = [
  'dirt', 'stone', 'cobblestone', 'any_log', 'oak_log', 'birch_log', 'spruce_log', 
  'oak_leaves', 'sand', 'gravel', 'coal_ore', 'iron_ore', 'gold_ore', 
  'diamond_ore', 'crafting_table', 'furnace', 'torch', 'bed'
];

const commonItems = [
  'wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe',
  'wooden_sword', 'stone_sword', 'iron_sword', 'diamond_sword',
  'wooden_axe', 'stone_axe', 'stick', 'oak_planks', 'coal', 'iron_ingot',
  'apple', 'bread', 'cooked_beef', 'bucket', 'water_bucket'
];

const commonMobs = [
  'zombie', 'skeleton', 'creeper', 'spider', 'cow', 'pig', 'sheep', 'chicken', 'villager'
];

const specifics = [];

// Generate explicit mining/breaking
commonBlocks.forEach(b => {
  specifics.push({
    name: `break_${b}`,
    desc: `Break a ${b} block.`,
    params: [],
    steps: [
      { op: "LOOK_AT", params: { target: b } },
      { op: "HOLD_LEFT_CLICK", params: { target: b } }
    ]
  });
  specifics.push({
    name: `move_to_${b}`,
    desc: `Move closer to ${b}.`,
    params: [],
    steps: [{ op: "MOVE_TO_TARGET", params: { target: b } }]
  });
});

// Generate explicit crafting and equipping
commonItems.forEach(i => {
  specifics.push({
    name: `craft_${i}`,
    desc: `Craft a ${i}.`,
    params: [],
    steps: [{ op: "CRAFT_RECIPE", params: { item: i } }]
  });
  specifics.push({
    name: `equip_${i}`,
    desc: `Equip ${i} to your hand.`,
    params: [],
    steps: [{ op: "EQUIP_ITEM", params: { item: i } }]
  });
});

// Generate explicit attacking
commonMobs.forEach(m => {
  specifics.push({
    name: `attack_${m}`,
    desc: `Attack a ${m}.`,
    params: [],
    steps: [
      { op: "MOVE_TO_TARGET", params: { target: m } },
      { op: "ATTACK_ENTITY", params: { target: m } }
    ]
  });
});

specifics.push({
  name: `eat_food`,
  desc: `Eat food to restore hunger.`,
  params: [],
  steps: [
    { op: "EAT_FOOD", params: {} }
  ]
});

const allScripts = [...generics, ...specifics];
let count = 0;

for (const script of allScripts) {
  const fileObj = {
    name: script.name,
    layer: "nano",
    description: script.desc,
    params: script.params || [],
    steps: script.steps
  };
  fs.writeFileSync(
    path.join(nanoDir, `${script.name}.json`), 
    JSON.stringify(fileObj, null, 2)
  );
  count++;
}

console.log(`Successfully generated ${count} Nano HAS scripts!`);
