# James v3: Hierarchical Action Script (HAS) AI Architecture

Welcome to James v3. This project is a highly advanced, autonomous Minecraft AI agent built on top of Mineflayer. James doesn't just execute simple commands; he perceives his environment, tracks his physiology, maintains memories, sets long-term goals, and writes his own code to learn new skills.

## The Core Philosophy
James operates using a **unified LLM architecture**. A single, powerful model (via the OpenAI-compatible Nvidia API, currently running 120B-class models) handles all high-level reasoning. 

Instead of generating raw, unpredictable code or blindly calling functions on every tick, the LLM acts as an orchestrator. It executes **Hierarchical Action Scripts (HAS)**. 

HAS is a data-driven system of JSON scripts categorized into three layers:
1. **Macro Scripts (Goals)**: e.g., "Build a house", "Gear up for mining". These call multiple Micro scripts.
2. **Micro Scripts (Tasks)**: e.g., "Mine a tree", "Craft planks". These call multiple Nano ops.
3. **Nano Ops (Primitives)**: e.g., `LOOK_AT`, `HOLD_LEFT_CLICK`, `EXPLORE_DIRECTION`. These are hardcoded directly into the bot's physical "muscles" (mineflayer API calls).

When James encounters a goal he doesn't know how to complete, his LLM has the ability to **Self-Program** by writing a new HAS JSON script on the fly and saving it to his `sandbox/` folder. Once learned, it becomes a permanent part of his skill tree!

---

## Architecture Overview

The system is designed entirely around human biology/neuroscience analogies to separate concerns cleanly.

### 1. The Brain (`src/brain/`)
- **`llm.js`**: The unified connection to the Nvidia API. All conscious thought, planning, and self-programming flows through this single interface.
- **`nervous_system.js`**: The central loop. It gathers all sensory data, tracks the FSM, builds the "State Block" (what James currently sees, feels, and holds), and feeds it to the LLM to decide the next action.
- **`planner.js` (Prefrontal Cortex)**: Runs independently to manage the Goal Queue. It looks at James's inventory tech-tree stage and queues up logical long-term goals (e.g., "Craft wooden pickaxe").
- **`mind.js` / `value_memory.js`**: The memory systems. They use LanceDB/Qdrant to store and retrieve long-term context about players, dangerous entities, and past conversations.
- **`learning.js`**: Watches for intense physical events (like taking damage) and can instantly crystallize "muscle-memory reflexes" to bypass the LLM and react instantly next time.

### 2. The HAS System (`src/brain/has/`)
- **`executor.js`**: The runtime engine for HAS. It parses the JSON scripts, resolves targets (like translating the concept `any_log` to physical block IDs), executes the logic via the `muscles`, and tracks execution history.
- **`feedback.js`**: The critic. After a script finishes, it compares a snapshot of James's state before and after. If the script failed a critical condition (a `FEEDBACK_GATE`), or failed to produce results, it provides negative reinforcement to the LLM.

### 3. The Body & Senses (`src/body/`, `src/senses/`)
- **`muscles.js`**: The physical layer. This maps Nano Ops from the HAS executor into actual `mineflayer` and `mineflayer-pathfinder` commands (walking, digging, placing blocks).
- **`physiology.js`**: Tracks internal variables like Pain, Dopamine, Serotonin, and Adrenaline based on what happens in the game. E.g., mining diamonds spikes dopamine; taking damage spikes pain and adrenaline.
- **`fsm/manager.js` & `fsm/instincts.js`**: Finite State Machines that keep James locked into an action until it finishes, preventing the LLM from hallucinating mid-task. Instincts can override the FSM for instant survival reflexes.
- **`senses/`**: Vision, hearing, and touch. They translate raw Minecraft world data into human-readable text strings for the LLM.

### 4. The Dashboard (`src/dashboard/`)
- A live, web-based React/HTML dashboard running on `http://localhost:3000`.
- **Telemetry**: View James's live dopamine/pain levels, inner monologue, vision cone, and active planner goals.
- **AI Chat Override**: A chat interface that allows you to talk to James directly. He will respond naturally based on his current world truth, and if you give him an imperative command (e.g., "Come here"), it instantly overrides his Planner queue! Includes a 5-second anti-spam cooldown to protect API limits.

---

## How to Run

1. Make sure you have Node.js 18+ installed.
2. Run `npm install` to install dependencies.
3. Configure your `.env` file:
   ```env
   SERVER_IP_PORT=localhost:25565
   SERVER_VERSION=1.21.1
   BOT_NAME=James
   
   NVIDIA_API_KEY=your_nvidia_api_key_here
   NVIDIA_MODEL=openai/gpt-oss-120b
   
   KEYDB_URL=redis://127.0.0.1:6379
   QDRANT_URL=http://127.0.0.1:6333
   ```
4. Start KeyDB and Qdrant (via Docker if available).
5. Run the bot: `npm run dev` or `node index.js`.
6. Open `http://localhost:3000` in your browser to view the Live Telemetry Dashboard.

---

## Modifying the Code
- To add new primitive physical actions, add them to `runNanoOp` inside `src/brain/has/executor.js`, then map them to `muscles.js`.
- To give James baseline knowledge, place text files in `data/knowledge/` and they will be ingested on startup.
- Never directly call `bot.chat` outside of `nervous_system.js` to ensure all chat goes through the memory buffer and cooldown limits.

> **Note:** This repository is actively maintained by minexblock.
