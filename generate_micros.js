const fs = require('fs');
const path = require('path');

const microDir = path.join(__dirname, 'src', 'brain', 'has', 'core', 'micro');
if (!fs.existsSync(microDir)) {
  fs.mkdirSync(microDir, { recursive: true });
}

const generics = [
  {
    name: "mine_wood",
    desc: "Generic: Finds any log and mines it.",
    steps: [
      { op: "RUN_NANO", script: "move_to_any_log" },
      { op: "RUN_NANO", script: "break_any_log" },
      { op: "FEEDBACK_GATE", check: "inventory_contains(any_log)", on_fail: "RETRY_STEP_0" }
    ]
  },
  {
    name: "mine_stone_type",
    desc: "Generic: Finds any stone variant and mines it.",
    steps: [
      { op: "RUN_NANO", script: "move_to_stone" },
      { op: "RUN_NANO", script: "break_stone" },
      { op: "FEEDBACK_GATE", check: "inventory_contains(cobblestone)", on_fail: "RETRY_STEP_0" }
    ]
  },
  {
    name: "craft_planks_generic",
    desc: "Generic: Crafts planks from any log in inventory.",
    steps: [
      { op: "OPEN_INVENTORY" },
      { op: "RUN_NANO", script: "craft_oak_planks" }, 
      { op: "FEEDBACK_GATE", check: "inventory_contains(oak_planks)", on_fail: "ABORT" }
    ]
  },
  {
    name: "craft_sticks_generic",
    desc: "Generic: Crafts sticks from any planks in inventory.",
    steps: [
      { op: "OPEN_INVENTORY" },
      { op: "RUN_NANO", script: "craft_stick" },
      { op: "FEEDBACK_GATE", check: "inventory_contains(stick)", on_fail: "ABORT" }
    ]
  }
];

const specifics = [];

// 1. Specialized Crafting (Tools & Utility)
const tools = ['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'wooden_sword', 'stone_sword', 'iron_sword', 'diamond_sword', 'wooden_axe', 'stone_axe'];
tools.forEach(t => {
  specifics.push({
    name: `craft_${t}`,
    desc: `Specialized: Craft a ${t}`,
    steps: [
      { op: "RUN_NANO", script: "craft_recipe", params: { item: t } },
      { op: "FEEDBACK_GATE", check: `inventory_contains(${t})`, on_fail: "ABORT" }
    ]
  });
});

const utilities = ['crafting_table', 'furnace', 'torch', 'bed', 'chest'];
utilities.forEach(u => {
  specifics.push({
    name: `craft_${u}`,
    desc: `Specialized: Craft a ${u}`,
    steps: [
      { op: "RUN_NANO", script: "craft_recipe", params: { item: u } },
      { op: "FEEDBACK_GATE", check: `inventory_contains(${u})`, on_fail: "ABORT" }
    ]
  });
});

// 2. Specialized Mining
const ores = ['coal_ore', 'iron_ore', 'gold_ore', 'diamond_ore'];
const getOreDrop = (ore) => {
  if (ore === 'iron_ore') return 'raw_iron';
  if (ore === 'gold_ore') return 'raw_gold';
  return ore.replace('_ore', '');
};

ores.forEach(o => {
  specifics.push({
    name: `mine_${o}`,
    desc: `Specialized: Find and mine ${o}`,
    steps: [
      { op: "RUN_NANO", script: `move_to_${o}` },
      { op: "RUN_NANO", script: `break_${o}` },
      { op: "FEEDBACK_GATE", check: `inventory_contains(${getOreDrop(o)})`, on_fail: "RETRY_STEP_0" }
    ]
  });
});

const blocks = ['dirt', 'sand', 'gravel'];
blocks.forEach(b => {
  specifics.push({
    name: `gather_${b}`,
    desc: `Specialized: Find and gather ${b}`,
    steps: [
      { op: "RUN_NANO", script: `move_to_${b}` },
      { op: "RUN_NANO", script: `break_${b}` },
      { op: "FEEDBACK_GATE", check: `inventory_contains(${b})`, on_fail: "RETRY_STEP_0" }
    ]
  });
});

// 3. Combat & Hunting
const prey = ['cow', 'pig', 'sheep', 'chicken'];
prey.forEach(p => {
  specifics.push({
    name: `hunt_${p}`,
    desc: `Specialized: Hunt a ${p} for food/drops`,
    steps: [
      { op: "RUN_NANO", script: `attack_${p}` },
      { op: "WAIT", params: { ms: 500 } }
    ]
  });
});

const enemies = ['zombie', 'skeleton', 'creeper', 'spider'];
enemies.forEach(e => {
  specifics.push({
    name: `defend_${e}`,
    desc: `Specialized: Defend against ${e}`,
    steps: [
      { op: "RUN_NANO", script: `attack_${e}` },
      { op: "WAIT", params: { ms: 500 } }
    ]
  });
});

// 4. Utility / Placement
const placables = ['crafting_table', 'furnace', 'torch', 'bed'];
placables.forEach(u => {
  specifics.push({
    name: `place_${u}`,
    desc: `Specialized: Place a ${u}`,
    steps: [
      { op: "RUN_NANO", script: "equip_item", params: { item: u } },
      { op: "RUN_NANO", script: "place_block", params: { block: u, target: "dirt" } },
      { op: "WAIT", params: { ms: 1000 } }
    ]
  });
});

specifics.push({
  name: "smelt_iron",
  desc: "Cooks raw iron in a nearby furnace to make an iron ingot. Requires a placed furnace and fuel (e.g. coal).",
  params: ["fuel"],
  steps: [
    {
      op: "RUN_NANO",
      script: "smelt_item",
      params: { fuel: "$fuel", item: "raw_iron", count: 3 }
    }
  ]
});

const allScripts = [...generics, ...specifics];
let count = 0;

for (const script of allScripts) {
  const fileObj = {
    name: script.name,
    layer: "micro",
    description: script.desc,
    params: script.params || [],
    steps: script.steps
  };
  fs.writeFileSync(
    path.join(microDir, `${script.name}.json`), 
    JSON.stringify(fileObj, null, 2)
  );
  count++;
}

console.log(`Successfully generated ${count} Micro HAS scripts!`);
