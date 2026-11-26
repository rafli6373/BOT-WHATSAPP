'use strict';

const { spawn, execSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const botEntry = path.join(__dirname, 'index.js');
const initialDelayMs = 1000;
const maxDelayMs = 30000;
const stableRuntimeMs = 60000;
const configuredHeapSize = process.env.BOT_MAX_OLD_SPACE_SIZE_MB || '4096';
const maxOldSpaceSize = Number(configuredHeapSize);
let child = null;
let restartTimer = null;
let restartDelayMs = initialDelayMs;
let startedAt = 0;
let stopping = false;

function scheduleRestart(reason) {
  if (stopping || restartTimer) return;

  if (Date.now() - startedAt >= stableRuntimeMs) {
    restartDelayMs = initialDelayMs;
  }

  const delay = restartDelayMs;
  restartDelayMs = Math.min(restartDelayMs * 2, maxDelayMs);
  console.error(`[Supervisor] ${reason}; restarting in ${delay}ms.`);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    startBot();
  }, delay);
}

function ensureDependencies() {
  const checkModules = ['axios', 'chalk', 'lilys-baileys', '@hapi/boom'];
  const missing = checkModules.filter(mod => !fs.existsSync(path.join(__dirname, 'node_modules', mod)));
  if (missing.length > 0) {
    console.log(`[Supervisor] Dependensi paket belum lengkap di server Pterodactyl (belum ada: ${missing.join(', ')}).`);
    console.log('[Supervisor] Sedang menjalankan "npm install" otomatis, mohon tunggu 1-2 menit...');
    try {
      execSync('npm install --omit=dev --no-audit --no-fund', {
        cwd: __dirname,
        stdio: 'inherit'
      });
      console.log('[Supervisor] Semua dependensi npm berhasil di-install!');
    } catch (e) {
      console.error('[Supervisor] Gagal menjalankan npm install otomatis:', e.message);
      try {
        console.log('[Supervisor] Mencoba menginstall paket inti secara spesifik...');
        execSync('npm install axios chalk@4.1.2 lilys-baileys @hapi/boom --no-audit --no-fund', {
          cwd: __dirname,
          stdio: 'inherit'
        });
        console.log('[Supervisor] Paket inti berhasil di-install!');
      } catch (err2) {
        console.error('[Supervisor] Gagal menginstall paket inti:', err2.message);
        return false;
      }
    }
  }
  return true;
}


function syncLatestFromGit() {
  if (!fs.existsSync(path.join(__dirname, '.git'))) return;
  try {
    console.log('[Supervisor] Menarik update kode terbaru dari GitHub...');
    execSync('git fetch origin main && git checkout origin/main -- Furina.js settings.js supervisor.js index.js lib/ scrape/ fitur/', {
      cwd: __dirname,
      stdio: 'inherit',
      timeout: 30000
    });
    console.log('[Supervisor] Kode berhasil diperbarui ke versi terbaru GitHub!');
  } catch (e) {
    console.warn('[Supervisor] Gagal auto-sync git:', e.message);
  }
}

function startBot() {
  syncLatestFromGit();
  if (stopping) return;
  if (!Number.isInteger(maxOldSpaceSize) || maxOldSpaceSize < 128) {
    console.error('[Supervisor] BOT_MAX_OLD_SPACE_SIZE_MB harus bilangan bulat minimal 128.');
    process.exitCode = 1;
    return;
  }
  if (!ensureDependencies()) {
    startedAt = Date.now();
    scheduleRestart('dependency installation failed');
    return;
  }

  startedAt = Date.now();
  console.log('[Supervisor] Starting bot process.');

  const bot = spawn(process.execPath, [`--max-old-space-size=${maxOldSpaceSize}`, botEntry], {
    cwd: __dirname,
    stdio: 'inherit',
    windowsHide: true
  });
  child = bot;

  bot.on('error', error => {
    console.error('[Supervisor] Could not start bot:', error);
  });

  bot.once('close', (code, signal) => {
    if (child === bot) child = null;
    if (stopping) return;
    scheduleRestart(`Bot exited (code ${code}, signal ${signal})`);
  });
}

function stopBot(signal) {
  if (stopping) return;
  stopping = true;
  if (restartTimer) clearTimeout(restartTimer);
  console.log(`[Supervisor] Received ${signal}; stopping bot.`);

  if (!child) return;
  child.kill(signal);

  const forceStopTimer = setTimeout(() => {
    if (child) child.kill('SIGKILL');
  }, 10000);
  forceStopTimer.unref();
}

process.on('SIGINT', () => stopBot('SIGINT'));
process.on('SIGTERM', () => stopBot('SIGTERM'));
process.on('uncaughtException', error => {
  console.error('[Supervisor] Uncaught exception:', error);
  if (child && !stopping) child.kill('SIGTERM');
});
process.on('unhandledRejection', reason => {
  console.error('[Supervisor] Unhandled rejection:', reason);
  if (child && !stopping) child.kill('SIGTERM');
});

startBot();