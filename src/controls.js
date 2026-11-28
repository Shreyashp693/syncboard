/**
 * src/controls.js — System control actions & App launcher
 *
 * All commands are async and non-blocking.
 * Provides fallback URLs for web apps if native desktop app is not found.
 */

'use strict';

const { exec } = require('child_process');
const fs = require('fs');

function run(cmd, ms = 5000) {
  return new Promise(resolve => {
    exec(cmd, { timeout: ms }, (err, out) => resolve(err ? '' : (out || '').trim()));
  });
}

// App mappings: Native Mac app names and fallback web URLs
const APP_REGISTRY = {
  'chrome': {
    names: ['Google Chrome', 'Chrome'],
    url: 'https://google.com'
  },
  'vscode': {
    names: ['Visual Studio Code', 'Code'],
    url: 'https://vscode.dev'
  },
  'terminal': {
    names: ['Terminal', 'iTerm', 'Ghostty', 'Alacritty'],
    url: null
  },
  'claude': {
    names: ['Claude'],
    url: 'https://claude.ai'
  },
  'chatgpt': {
    names: ['ChatGPT'],
    url: 'https://chatgpt.com'
  },
  'antigravity': {
    names: ['Antigravity IDE', 'Antigravity'],
    url: null
  },
  'postman': {
    names: ['Postman'],
    url: 'https://web.postman.co'
  },
  'spotify': {
    names: ['Spotify'],
    url: 'https://open.spotify.com'
  },
  'discord': {
    names: ['Discord'],
    url: 'https://discord.com/app'
  },
  'notion': {
    names: ['Notion'],
    url: 'https://notion.so'
  },
  'docker': {
    names: ['Docker', 'Docker Desktop'],
    url: 'https://hub.docker.com'
  },
  'github': {
    names: ['GitHub Desktop', 'GitHub'],
    url: 'https://github.com'
  }
};

/** Lock / sleep the display */
async function lockScreen() {
  await run('pmset displaysleepnow');
  return { ok: true, action: 'lock' };
}

/** Toggle system audio mute */
async function toggleMute() {
  await run("osascript -e 'set volume output muted not (output muted of (get volume settings))'");
  const muted = (await run("osascript -e 'output muted of (get volume settings)'")) === 'true';
  return { ok: true, muted };
}

/** Set output volume 0–100 */
async function setVolume(level) {
  const v = Math.round(Math.min(100, Math.max(0, level)));
  await run(`osascript -e 'set volume output volume ${v}'`);
  return { ok: true, volume: v };
}

/** Toggle show desktop / Mission Control */
async function toggleDesktop() {
  await run('open -a "Mission Control"');
  return { ok: true, action: 'desktop' };
}

/** Trigger interactive or instant snip */
async function snip(mode = 'interactive') {
  if (mode === 'interactive') {
    // Open macOS interactive area selection snip tool directly onto clipboard
    exec('screencapture -i -c');
    return { ok: true, action: 'snip_area' };
  } else {
    // Full screen capture to desktop
    const f = `${process.env.HOME}/Desktop/Snip_${Date.now()}.png`;
    await run(`screencapture -x "${f}"`);
    return { ok: true, file: f };
  }
}

/** Open an application by id or name */
async function launchApp(appIdOrName) {
  if (!appIdOrName || typeof appIdOrName !== 'string') return { ok: false, err: 'Missing app name' };
  const key = appIdOrName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const entry = APP_REGISTRY[key];

  if (entry) {
    // Try native app names
    for (const name of entry.names) {
      const res = await run(`open -a "${name}" 2>&1`);
      if (!res.includes('Unable to find') && !res.includes('execution error')) {
        return { ok: true, type: 'native', name };
      }
    }
    // Fallback to URL if native app not installed
    if (entry.url) {
      await run(`open "${entry.url}"`);
      return { ok: true, type: 'web', url: entry.url };
    }
  }

  // Generic open
  const sanitized = appIdOrName.replace(/["`$;|&]/g, '');
  const out = await run(`open -a "${sanitized}" 2>&1`);
  if (out.includes('Unable to find')) {
    // Try as URL
    if (appIdOrName.startsWith('http')) {
      await run(`open "${sanitized}"`);
      return { ok: true, type: 'url' };
    }
    return { ok: false, err: `App '${sanitized}' not found on Mac` };
  }
  return { ok: true, type: 'native', name: sanitized };
}

/** Capture a screenshot buffer (for remote viewing) */
function screenshot() {
  return new Promise(resolve => {
    const f = `/tmp/phonedash_${Date.now()}.png`;
    exec(`screencapture -x "${f}"`, { timeout: 8000 }, (err) => {
      if (err || !fs.existsSync(f)) return resolve(null);
      const buf = fs.readFileSync(f);
      try { fs.unlinkSync(f); } catch {}
      resolve(buf);
    });
  });
}

module.exports = {
  lockScreen,
  toggleMute,
  setVolume,
  toggleDesktop,
  snip,
  launchApp,
  screenshot,
  APP_REGISTRY
};
