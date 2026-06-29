/**
 * display.js
 * Renders a live, updating dashboard of all bot senses to stdout.
 * Clears and redraws the console every REFRESH_MS milliseconds.
 */

const chalk = require('chalk');

const REFRESH_MS = 250;

// ── Helpers ──────────────────────────────────────────────────────
const dim    = chalk.gray;
const bright = chalk.white.bold;
const good   = chalk.greenBright;
const warn   = chalk.yellow;
const danger = chalk.redBright;
const info   = chalk.cyanBright;
const accent = chalk.magentaBright;
const label  = chalk.hex('#888');

function bar(current, max, width = 20) {
  const filled = Math.round((current / max) * width);
  const empty  = width - filled;
  return good('█'.repeat(filled)) + dim('░'.repeat(empty));
}

function hpColor(hp, max = 20) {
  const ratio = hp / max;
  if (ratio > 0.6) return good(`${hp.toFixed(1)}`);
  if (ratio > 0.3) return warn(`${hp.toFixed(1)}`);
  return danger(`${hp.toFixed(1)}`);
}

function dirArrow(dir) {
  const map = {
    'North': '↑', 'South': '↓', 'East': '→', 'West': '←',
    'North-East': '↗', 'North-West': '↖', 'South-East': '↘', 'South-West': '↙',
  };
  return map[dir] || '?';
}

function pad(str, len) {
  const plain = str.replace(/\u001b\[[0-9;]*m/g, '');
  const diff  = len - plain.length;
  return str + ' '.repeat(Math.max(0, diff));
}

function ruler(width = 70) {
  return dim('─'.repeat(width));
}

function header(title, width = 70) {
  const side = Math.floor((width - title.length - 2) / 2);
  return dim('─'.repeat(side)) + ' ' + bright(title) + ' ' + dim('─'.repeat(side));
}

// ── Renderer ─────────────────────────────────────────────────────
function render(bot, visionSnapshot, getRecentSounds, getRecentHits, logFile = 'n/a') {
  const lines = [];
  const now   = new Date().toISOString();

  lines.push('');
  lines.push(header('🤖  BOT SENSORY DASHBOARD'));
  lines.push(dim(`  Updated: ${now}`));
  lines.push('');

  // ── Status ──────────────────────────────────────────────────────
  const hp   = bot.health ?? 0;
  const food = bot.food   ?? 0;
  const { pos, facing } = visionSnapshot;

  lines.push(header('STATUS'));
  lines.push(
    `  ${label('Health')}  ${bar(hp, 20)} ${hpColor(hp)}/20  ` +
    `${label('Food')} ${bar(food, 20)} ${warn(food)}/20`
  );
  lines.push(
    `  ${label('Pos')}     ` +
    `${info(`X: ${pos?.x ?? '?'}`)}  ${info(`Y: ${pos?.y ?? '?'}`)}  ${info(`Z: ${pos?.z ?? '?'}`)}  ` +
    `${label('Facing')} ${accent(facing ?? '?')} ${dirArrow(facing)}`
  );
  lines.push('');

  // ── Vision: blocks ───────────────────────────────────────────────
  lines.push(header('👁  VISION — NEARBY BLOCKS (closest 10)'));
  const blocks = visionSnapshot.blocks?.slice(0, 10) ?? [];
  if (blocks.length === 0) {
    lines.push(dim('  No blocks detected nearby.'));
  } else {
    lines.push(
      `  ${pad(label('Block'), 22)}${pad(label('Dir'), 14)}${pad(label('Dist'), 10)}${label('Height')}`
    );
    for (const b of blocks) {
      const heightStr = b.height === 0 ? dim('same') : b.height > 0 ? good(`+${b.height}`) : warn(`${b.height}`);
      lines.push(
        `  ${pad(bright(b.name), 22)}` +
        `${pad(info(b.direction + ' ' + dirArrow(b.direction)), 22)}` +
        `${pad(accent(b.distance + 'm'), 10)}` +
        `${heightStr}`
      );
    }
  }
  lines.push('');

  // ── Vision: entities ─────────────────────────────────────────────
  lines.push(header('👥  VISION — NEARBY ENTITIES'));
  const entities = visionSnapshot.entities ?? [];
  if (entities.length === 0) {
    lines.push(dim('  No entities nearby.'));
  } else {
    lines.push(
      `  ${pad(label('Name'), 20)}${pad(label('Type'), 12)}${pad(label('Dir'), 14)}${pad(label('Dist'), 10)}${label('Height')}`
    );
    for (const e of entities) {
      const heightStr = e.height === 0 ? dim('same') : e.height > 0 ? good(`+${e.height}`) : warn(`${e.height}`);
      lines.push(
        `  ${pad(danger(e.name), 20)}` +
        `${pad(dim(e.type), 12)}` +
        `${pad(info(e.direction + ' ' + dirArrow(e.direction)), 22)}` +
        `${pad(accent(e.distance + 'm'), 10)}` +
        `${heightStr}`
      );
    }
  }
  lines.push('');

  // ── Hearing ──────────────────────────────────────────────────────
  lines.push(header('👂  HEARING — SOUNDS (last 1s)'));
  const sounds = getRecentSounds(1000);
  if (sounds.length === 0) {
    lines.push(dim('  Silence...'));
  } else {
    for (const s of sounds.slice(-5)) {
      lines.push(
        `  ${good('♪')} ${bright(s.sound.split('.').slice(-2).join('.'))}  ` +
        `${label('dist:')} ${accent(s.distance + 'm')}  ` +
        `${label('vol:')} ${dim(s.volume)}  ${label('pitch:')} ${dim(s.pitch)}`
      );
    }
  }
  lines.push('');

  // ── Touch / Hits ─────────────────────────────────────────────────
  lines.push(header('👊  TOUCH — RECENT HITS (last 5s)'));
  const hits = getRecentHits(5000);
  if (hits.length === 0) {
    lines.push(dim('  No hits detected recently.'));
  } else {
    for (const h of hits.slice(-5)) {
      const ago = ((Date.now() - h.ts) / 1000).toFixed(1);
      lines.push(
        `  ${danger('⚔')}  Hit by ${danger(h.attackerName)}  ` +
        `from ${warn(h.side)}  ` +
        `| HP at time: ${hpColor(h.health ?? 0)}  ` +
        `${dim(`(${ago}s ago)`)}`
      );
    }
  }
  lines.push('');
  lines.push(ruler());
  lines.push(dim(`  Log → ${logFile}`));
  lines.push('');

  return lines.join('\n');
}

// ── Loop ─────────────────────────────────────────────────────────
function startDisplay(bot, visionFn, getRecentSounds, getRecentHits, logFile = 'n/a') {
  let timer;

  function refresh() {
    const snapshot = visionFn(bot);
    const output   = render(bot, snapshot, getRecentSounds, getRecentHits, logFile);

    // Move cursor to top-left and erase screen from cursor down
    process.stdout.write('\x1B[H\x1B[J');
    process.stdout.write(output);
  }

  // Initial clear
  process.stdout.write('\x1B[2J\x1B[H');

  timer = setInterval(refresh, REFRESH_MS);

  // Stop on Ctrl+C
  process.on('SIGINT', () => {
    clearInterval(timer);
    process.stdout.write('\n' + chalk.yellow('Bot stopped. Log saved.\n'));
    process.exit(0);
  });

  return timer;
}

module.exports = { startDisplay };
