const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const chalk = require('chalk');

let io;
let lastChatTime = 0;
let chatCallback = null;

function setChatCallback(cb) {
  chatCallback = cb;
}

function startDashboard() {
  if (io) {
    console.log(chalk.yellow('[Dashboard] Server already started. Ignoring duplicate call.'));
    return;
  }
  const app = express();
  const server = http.createServer(app);
  io = new Server(server, { cors: { origin: '*' } });

  app.use(express.static(path.join(__dirname, 'public')));

  io.on('connection', (socket) => {
    socket.on('chat_message', async (msg) => {
      const now = Date.now();
      if (now - lastChatTime < 5000) {
        socket.emit('chat_reply', 'Chill out! I am on a 5 second cooldown.');
        return;
      }
      lastChatTime = now;
      console.log(chalk.cyan(`[Dashboard] User says: "${msg}"`));
      
      if (chatCallback) {
        try {
          const reply = await chatCallback(msg);
          if (reply) socket.emit('chat_reply', reply);
        } catch (err) {
          console.error(chalk.red(`[Dashboard] chatCallback error: ${err.message}`));
          socket.emit('chat_reply', 'Sorry, I am having trouble thinking right now.');
        }
      }
    });
  });

  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.log(chalk.yellow('[Dashboard] Port 3000 is in use (zombie process). Dashboard skipped.'));
    } else {
      console.error(chalk.red(`[Dashboard] Error: ${e.message}`));
    }
  });

  server.listen(3000, () => {
    console.log(chalk.cyanBright('[Dashboard] Live GUI running on http://localhost:3000'));
  });
}

function broadcastState(state) {
  if (io && state) {
    io.emit('state', state);
  }
}

module.exports = {
  startDashboard,
  broadcastState,
  setChatCallback
};
