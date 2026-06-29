const fs = require('fs');
const path = require('path');

const macroDir = path.join(__dirname, 'src', 'brain', 'has', 'core', 'macro');
if (!fs.existsSync(macroDir)) {
  fs.mkdirSync(macroDir, { recursive: true });
}

const macros = [
  {
    name: "gear_up_wood",
    desc: "Tech Tree: Progresses to the wooden age by gathering wood, crafting a table, and making a wooden pickaxe.",
    steps: [
      { op: "RUN_MICRO", script: "mine_wood" },
      { op: "RUN_MICRO", script: "craft_planks_generic" },
      { op: "RUN_MICRO", script: "craft_sticks_generic" },
      { op: "RUN_MICRO", script: "craft_crafting_table" },
      { op: "RUN_MICRO", script: "place_crafting_table" },
      { op: "RUN_MICRO", script: "craft_wooden_pickaxe" },
      { op: "FEEDBACK_GATE", check: "inventory_contains(wooden_pickaxe)", on_fail: "ABORT" }
    ]
  },
  {
    name: "gear_up_stone",
    desc: "Tech Tree: Progresses to the stone age by mining stone, making a furnace, and crafting stone tools.",
    steps: [
      { op: "RUN_MICRO", script: "mine_stone_type" },
      { op: "RUN_MICRO", script: "mine_stone_type" },
      { op: "RUN_MICRO", script: "mine_stone_type" },
      { op: "RUN_MICRO", script: "craft_stone_pickaxe" },
      { op: "RUN_MICRO", script: "craft_stone_sword" },
      { op: "RUN_MICRO", script: "craft_furnace" },
      { op: "RUN_MICRO", script: "place_furnace" },
      { op: "FEEDBACK_GATE", check: "inventory_contains(stone_pickaxe)", on_fail: "ABORT" }
    ]
  },
  {
    name: "gear_up_iron",
    desc: "Tech Tree: Progresses to the iron age by mining iron and smelting it into ingots.",
    steps: [
      { op: "RUN_MICRO", script: "mine_iron_ore" },
      { op: "RUN_MICRO", script: "mine_coal_ore" },
      { op: "RUN_MICRO", script: "place_furnace" }, // In case not placed
      { op: "RUN_MICRO", script: "smelt_iron", params: { fuel: "coal" } },
      { op: "RUN_MICRO", script: "craft_iron_pickaxe" },
      { op: "FEEDBACK_GATE", check: "inventory_contains(iron_pickaxe)", on_fail: "ABORT" }
    ]
  },
  {
    name: "gather_and_cook_food",
    desc: "Survival: Hunts animals and cooks the meat.",
    steps: [
      { op: "RUN_MICRO", script: "hunt_cow" },
      { op: "RUN_MICRO", script: "hunt_pig" },
      { op: "RUN_MICRO", script: "mine_wood" },
      { op: "RUN_MICRO", script: "place_furnace" },
      { op: "RUN_NANO", script: "smelt_item", params: { fuel: "oak_log", item: "beef", count: 1 } },
      { op: "RUN_NANO", script: "smelt_item", params: { fuel: "oak_log", item: "porkchop", count: 1 } }
    ]
  },
  {
    name: "survive_night",
    desc: "Survival: Safely passes the night by sleeping in a bed.",
    steps: [
      { op: "RUN_MICRO", script: "hunt_sheep" },
      { op: "RUN_MICRO", script: "hunt_sheep" },
      { op: "RUN_MICRO", script: "hunt_sheep" },
      { op: "RUN_MICRO", script: "craft_bed" },
      { op: "RUN_MICRO", script: "place_bed" },
      { op: "SLEEP" },
      { op: "WAIT", params: { ms: 10000 } }
    ]
  },
  {
    name: "stockpile_wood",
    desc: "Resource: Gathers a large amount of wood.",
    steps: [
      { op: "RUN_MICRO", script: "mine_wood" },
      { op: "RUN_MICRO", script: "mine_wood" },
      { op: "RUN_MICRO", script: "mine_wood" },
      { op: "RUN_MICRO", script: "mine_wood" },
      { op: "RUN_MICRO", script: "mine_wood" }
    ]
  },
  {
    name: "stockpile_cobble",
    desc: "Resource: Gathers a large amount of cobblestone.",
    steps: [
      { op: "RUN_MICRO", script: "mine_stone_type" },
      { op: "RUN_MICRO", script: "mine_stone_type" },
      { op: "RUN_MICRO", script: "mine_stone_type" },
      { op: "RUN_MICRO", script: "mine_stone_type" },
      { op: "RUN_MICRO", script: "mine_stone_type" }
    ]
  },
  {
    name: "secure_area",
    desc: "Defense: Secures the immediate area by clearing mobs and placing torches.",
    steps: [
      { op: "RUN_MICRO", script: "defend_zombie" },
      { op: "RUN_MICRO", script: "defend_creeper" },
      { op: "RUN_MICRO", script: "place_torch" },
      { op: "RUN_MICRO", script: "place_torch" }
    ]
  }
];

let count = 0;

for (const script of macros) {
  const fileObj = {
    name: script.name,
    layer: "macro",
    description: script.desc,
    params: script.params || [],
    steps: script.steps
  };
  fs.writeFileSync(
    path.join(macroDir, `${script.name}.json`), 
    JSON.stringify(fileObj, null, 2)
  );
  count++;
}

console.log(`Successfully generated ${count} Macro HAS scripts!`);
