# Quick Start Guide: James AI (HA-Dev Bot)

Welcome! This guide will walk you through everything you need to set up the James Minecraft AI bot locally, including setting up his memory databases, acquiring an LLM API key, and connecting him to your Minecraft server.

---

## 1. Prerequisites

Before you begin, ensure you have the following installed on your machine:
- **Node.js** (v18 or higher recommended)
- **Docker Desktop** (Required for his memory databases)
- **Git** (To clone this repository)

---

## 2. Setting Up the AI Memory Databases (Docker)

James relies on two external databases for his advanced memory systems: **KeyDB** (for short-term fast memory) and **Qdrant** (for long-term vector semantic memory). Both are easily managed via Docker.

1. Open a terminal inside the root folder of this project.
2. Run the following command to start both databases in the background:
   ```bash
   docker-compose up -d
   ```
3. Docker will download the necessary images and spin up the `mc_ai_keydb` and `mc_ai_qdrant` containers. They will automatically restart if you reboot your PC.

---

## 3. Acquiring the LLM API Key (Nvidia LLM Cloud)

James runs on cutting-edge open-source LLMs. We highly recommend using **GPT OSS 120B** hosted via Nvidia's Cloud for maximum intelligence and speed.

1. Go to the [Nvidia API Portal / Build interface](https://build.nvidia.com/) (or their equivalent developer console for API access).
2. Create an account or log in.
3. Generate a new API Key.
4. Copy the API Key to your clipboard.

*(Note: While you can configure other models, `openai/gpt-oss-120b` is the officially supported and recommended model for optimal execution speeds and reasoning.)*

---

## 4. Configuring the Environment (`.env`)

You need to tell James how to connect to the world and how to use his brain. 

Create a file named `.env` in the root of your project folder (next to `package.json`). Open it in a text editor and fill it out like this:

```env
# Minecraft Server Connection
SERVER_IP_PORT=your_server_ip:your_port   # e.g., play.example.com:25565
SERVER_VERSION=1.21.11                    # The version of your MC server
BOT_NAME=james                            # The username the bot will join as

# Remote Heavy LLM (NVIDIA Cloud)
NVIDIA_API_KEY=your_copied_api_key_here
NVIDIA_MODEL=openai/gpt-oss-120b

# Memory Systems (Leave these as default if using docker-compose)
KEYDB_URL=redis://127.0.0.1:6379
QDRANT_URL=http://127.0.0.1:6333
```

---

## 5. Installing Dependencies & Booting Up

1. Open your terminal in the project root.
2. Install all the necessary Node.js packages:
   ```bash
   npm install
   ```
3. Boot up James and the Telemetry Dashboard:
   ```bash
   npm run dev
   ```
4. Once running, James will attempt to join the Minecraft server specified in your `.env`.
5. Open your web browser and go to `http://localhost:3000` to view the **Live Telemetry Dashboard**, monitor his brain activity, and send direct commands!
