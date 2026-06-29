# HAS (Hierarchical Action Scripts) System

Welcome to James's action execution system.

## The Separation of Powers
1. **Core (`core/`)**: Developer-written JSON scripts. This is READ-ONLY for you.
   - `nano`: Atomic API wrappers (e.g., `look_at`, `break_block`).
   - `micro`: Basic compositions (e.g., `mine_log`, `craft_planks`).
   - `macro`: Survival sequences (e.g., `bootstrap_tools`).
2. **Sandbox (`sandbox/`)**: LLM-written JSON scripts. This is READ-WRITE for you.
   - You can create new `micro` or `macro` scripts here to teach James new skills.
   - `memory`: Store episodic memories or spatial maps (JSON format).

## Script Format
Scripts are JSON files. Every step runs an `op`.
Example `craft_planks.json`:
```json
{
  "name": "craft_planks",
  "layer": "micro",
  "steps": [
    { "op": "RUN_NANO", "script": "open_inventory" },
    { "op": "PLACE_IN_SLOT", "item": "any_log", "slot": "crafting_0" },
    { "op": "COLLECT_OUTPUT" },
    { "op": "CLOSE_INVENTORY" }
  ]
}
```

## Feedback
Check the `feedback/` folder or the Fast LLM prompt for the `ActionResult` of previous steps. Use `FEEDBACK_GATE` ops to check conditions before advancing steps in your scripts.
