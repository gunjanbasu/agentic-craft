const fs = require('fs');
const path = require('path');

const nanoDir = path.join(__dirname, 'src', 'brain', 'has', 'core', 'nano');
const microDir = path.join(__dirname, 'src', 'brain', 'has', 'core', 'micro');
const macroDir = path.join(__dirname, 'src', 'brain', 'has', 'core', 'macro');

// --- NANOS ---
const nanos = [
  { name: "eat_food", desc: "Eats the currently held food item.", steps: [{ op: "USE_ITEM", params: { ms: 2000 } }] },
  { name: "drop_dirt", desc: "Drops a stack of dirt from inventory.", steps: [{ op: "DROP_ITEM", params: { item: "dirt" } }] },
  { name: "drop_cobblestone", desc: "Drops a stack of cobblestone from inventory.", steps: [{ op: "DROP_ITEM", params: { item: "cobblestone" } }] },
  { name: "equip_helmet", desc: "Equips a helmet if held.", steps: [{ op: "EQUIP_ARMOR", params: { item: "iron_helmet", destination: "head" } }] },
  { name: "equip_chestplate", desc: "Equips a chestplate.", steps: [{ op: "EQUIP_ARMOR", params: { item: "iron_chestplate", destination: "torso" } }] },
  { name: "equip_leggings", desc: "Equips leggings.", steps: [{ op: "EQUIP_ARMOR", params: { item: "iron_leggings", destination: "legs" } }] },
  { name: "equip_boots", desc: "Equips boots.", steps: [{ op: "EQUIP_ARMOR", params: { item: "iron_boots", destination: "feet" } }] },
  { name: "sleep_in_bed", desc: "Sleeps in a nearby bed.", steps: [{ op: "USE_ITEM", params: { target_block: "red_bed" } }] },
  { name: "milk_cow", desc: "Uses a bucket on a cow.", steps: [{ op: "INTERACT_ENTITY", params: { target: "cow", item: "bucket" } }] },
  { name: "shear_sheep", desc: "Uses shears on a sheep.", steps: [{ op: "INTERACT_ENTITY", params: { target: "sheep", item: "shears" } }] },
  { name: "follow_player", desc: "Follows a player character.", params: ["target"], steps: [{ op: "FOLLOW_ENTITY", params: { target: "$target" } }] },
  { name: "say_hello", desc: "Says hello in chat.", steps: [{ op: "CHAT", params: { message: "Hello there!" } }] },
  { name: "say_help", desc: "Asks for help in chat.", steps: [{ op: "CHAT", params: { message: "I need some help, can someone assist me?" } }] },
  { name: "say_done", desc: "Announces completion in chat.", params: ["message"], steps: [{ op: "CHAT", params: { message: "$message" } }] }
];

// --- MICROS ---
const micros = [
  {
    name: "manage_inventory",
    desc: "Clears useless items from the inventory.",
    steps: [
      { op: "RUN_NANO", script: "drop_dirt" },
      { op: "RUN_NANO", script: "drop_cobblestone" }
    ]
  },
  {
    name: "shepherd_routine",
    desc: "Finds a sheep, moves to it, and shears it.",
    steps: [
      { op: "RUN_NANO", script: "move_to_target", params: { target: "sheep" } },
      { op: "RUN_NANO", script: "shear_sheep" }
    ]
  },
  {
    name: "milking_routine",
    desc: "Finds a cow, moves to it, and milks it.",
    steps: [
      { op: "RUN_NANO", script: "move_to_target", params: { target: "cow" } },
      { op: "RUN_NANO", script: "milk_cow" }
    ]
  }
];

// --- MACROS ---
const macros = [
  {
    name: "assist_player",
    desc: "Follows the player, announces presence, and helps them.",
    steps: [
      { op: "RUN_NANO", script: "say_hello" },
      { op: "RUN_NANO", script: "follow_player" },
      { op: "WAIT", params: { ms: 5000 } }
    ]
  },
  {
    name: "establish_base",
    desc: "Finds a spot, builds basic utilities, and sleeps.",
    steps: [
      { op: "RUN_MICRO", script: "place_crafting_table" },
      { op: "RUN_MICRO", script: "place_furnace" },
      { op: "RUN_MICRO", script: "place_torch" },
      { op: "RUN_NANO", script: "sleep_in_bed" }
    ]
  }
];

function generate(list, dir, layerName) {
  let count = 0;
  for (const script of list) {
    const fileObj = {
      name: script.name,
      layer: layerName,
      description: script.desc,
      params: script.params || [],
      steps: script.steps
    };
    fs.writeFileSync(
      path.join(dir, `${script.name}.json`),
      JSON.stringify(fileObj, null, 2)
    );
    count++;
  }
  console.log(`Generated ${count} scripts for ${layerName}`);
}

generate(nanos, nanoDir, "nano");
generate(micros, microDir, "micro");
generate(macros, macroDir, "macro");
