/**
 * bot.js
 * Creates and configures the Mineflayer bot instance.
 */

require('dotenv').config();
const mineflayer = require('mineflayer');

function createBot() {
  const serverAddress = process.env.SERVER_IP_PORT || '127.0.0.1:25565';
  const [host, portStr] = serverAddress.split(':');
  const port = portStr ? parseInt(portStr, 10) : 25565;

  const bot = mineflayer.createBot({
    host,
    port,
    username: process.env.BOT_NAME || 'Bot',
    version:  process.env.SERVER_VERSION || false,
  });

  return bot;
}

module.exports = { createBot };
