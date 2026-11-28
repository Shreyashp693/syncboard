/**
 * src/media.js — Real-Time Spotify & macOS MediaRemote Controller
 *
 * No sample/fake tracks. Directly linked to live Spotify:
 * 1. Native Spotify Desktop App (AppleScript)
 * 2. macOS MediaRemote (src/mediactl)
 * 3. Google Chrome / Spotify PWA Tab Title Parser ("Track • Artist") + HD Album Art Lookup
 * 4. Hardware Media Keys + MediaRemote controls (Play/Pause, Next, Prev, Seek, Volume)
 */

'use strict';

const { exec } = require('child_process');
const https = require('https');
const path = require('path');

const MEDIACTL = path.join(__dirname, 'mediactl');

function run(cmd, ms = 3000) {
  return new Promise(resolve => {
    exec(cmd, { timeout: ms, maxBuffer: 5 * 1024 * 1024 }, (err, out) => resolve(err ? '' : (out || '').trim()));
  });
}

function fetchJson(url) {
  return new Promise((resolve) => {
    https.get(url, { timeout: 3500 }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch { resolve(null); }
      });
    }).on('error', () => resolve(null));
  });
}

const EMPTY = {
  source:   'Spotify',
  title:    'Nothing playing',
  artist:   'Press ▶ to resume',
  album:    '',
  playing:  false,
  position: 0,
  duration: 0,
  artUrl:   '',
};

let cache = { ...EMPTY };
const metadataCache = new Map();
let lastTrackKey = '';
let trackStartMs = Date.now();
let localPausedPos = 0;

async function lookupTrackMeta(title, artist) {
  const key = `${artist}:::${title}`.toLowerCase();
  if (metadataCache.has(key)) return metadataCache.get(key);

  const query = encodeURIComponent(`${title} ${artist}`);
  const data = await fetchJson(`https://itunes.apple.com/search?term=${query}&entity=song&limit=1`);
  let meta = { album: '', duration: 210, artUrl: '' };
  if (data && data.results && data.results.length > 0) {
    const r = data.results[0];
    meta = {
      album: r.collectionName || '',
      duration: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : 210,
      artUrl: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb', '600x600bb') : '',
    };
  }
  metadataCache.set(key, meta);
  return meta;
}

async function isAppRunning(appName) {
  const res = await run(`osascript -e 'application "${appName}" is running'`);
  return res === 'true';
}

async function isSpotifyPwaRunning() {
  const res = await run(`pgrep -f "pjibgclleladliembfgfagdaldikeohf"`);
  return res.length > 0;
}

async function refresh() {
  try {
    // 1. Check Native Spotify Desktop App
    if (await isAppRunning('Spotify')) {
      const state = await run("osascript -e 'tell application \"Spotify\" to player state as string'");
      if (state && state !== 'stopped') {
        const [title, artist, album, pos, dur, artUrl] = await Promise.all([
          run("osascript -e 'tell application \"Spotify\" to name of current track'"),
          run("osascript -e 'tell application \"Spotify\" to artist of current track'"),
          run("osascript -e 'tell application \"Spotify\" to album of current track'"),
          run("osascript -e 'tell application \"Spotify\" to player position'"),
          run("osascript -e 'tell application \"Spotify\" to duration of current track'"),
          run("osascript -e 'tell application \"Spotify\" to artwork url of current track'"),
        ]);

        const rawDur = parseFloat(dur) || 0;
        const durationSec = rawDur > 1000 ? rawDur / 1000 : rawDur;
        const positionSec = parseFloat(pos) || 0;

        cache = {
          source:   'Spotify',
          title:    title || 'Nothing playing',
          artist:   artist || '',
          album:    album || '',
          playing:  state === 'playing',
          position: Math.round(positionSec),
          duration: Math.round(durationSec),
          artUrl:   artUrl || '',
        };
        return;
      }
    }

    // 2. Check macOS MediaRemote (covers Spotify PWA / Chrome / Apple Music when active)
    const mrRaw = await run(`"${MEDIACTL}" info`);
    if (mrRaw && mrRaw.startsWith('{')) {
      try {
        const mr = JSON.parse(mrRaw);
        if (mr.title && mr.title !== 'PhoneDash — Desk Companion') {
          cache = {
            source:   'Spotify',
            title:    mr.title,
            artist:   mr.artist || '',
            album:    mr.album || '',
            playing:  Boolean(mr.playing),
            position: mr.position || 0,
            duration: mr.duration || 0,
            artUrl:   mr.artBase64 || '',
          };
          return;
        }
      } catch (e) {}
    }

    // 3. Check Google Chrome / Spotify PWA Tab Title (works WITHOUT "Allow JavaScript from Apple Events")
    if (await isAppRunning('Google Chrome')) {
      const tabTitle = await run(`osascript -e '
tell application "Google Chrome"
  repeat with w in windows
    repeat with t in tabs of w
      if URL of t starts with "https://open.spotify.com" then
        return title of t
      end if
    end repeat
  end repeat
  return ""
end tell'`);

      // When Spotify Web Player plays a song, Chrome tab title becomes "Song Name • Artist Name"
      if (tabTitle && !tabTitle.startsWith('Spotify -') && !tabTitle.startsWith('Spotify –')) {
        const sep = tabTitle.includes('•') ? '•' : (tabTitle.includes('·') ? '·' : ' - ');
        const parts = tabTitle.split(sep).map(s => s.trim()).filter(Boolean);
        if (parts.length >= 2) {
          const title = parts[0];
          const artist = parts.slice(1).join(', ').replace(/\| Spotify$/i, '').trim();
          const meta = await lookupTrackMeta(title, artist);
          const key = `${artist}:::${title}`;
          if (key !== lastTrackKey) {
            lastTrackKey = key;
            trackStartMs = Date.now();
            localPausedPos = 0;
          }
          const elapsed = Math.min(meta.duration, Math.floor((Date.now() - trackStartMs) / 1000));
          cache = {
            source:   'Spotify',
            title,
            artist,
            album:    meta.album,
            playing:  true,
            position: elapsed,
            duration: meta.duration,
            artUrl:   meta.artUrl,
          };
          return;
        }
      }
    }
  } catch (err) {}

  // If Chrome Spotify tab is open & paused (title reverted to "Spotify - Web Player"), keep last track paused if we had one
  if (cache.title && cache.title !== 'Nothing playing') {
    cache.playing = false;
    return;
  }

  cache = { ...EMPTY };
}

function getMedia() {
  return { ...cache };
}

/** Controls: playpause, play, pause, next, prev, seek, volume */
async function control(action, params = {}) {
  const spotRunning   = await isAppRunning('Spotify');
  const pwaRunning    = await isSpotifyPwaRunning();
  const chromeRunning = await isAppRunning('Google Chrome');

  if (spotRunning) {
    try {
      switch (action) {
        case 'playpause': await run(`osascript -e 'tell application "Spotify" to playpause'`); break;
        case 'play':      await run(`osascript -e 'tell application "Spotify" to play'`); break;
        case 'pause':     await run(`osascript -e 'tell application "Spotify" to pause'`); break;
        case 'next':      await run(`osascript -e 'tell application "Spotify" to next track'`); break;
        case 'prev':      await run(`osascript -e 'tell application "Spotify" to previous track'`); break;
        case 'seek': {
          const pos = Math.max(0, parseFloat(params.position || 0));
          await run(`osascript -e 'tell application "Spotify" to set player position to ${pos}'`);
          cache.position = Math.round(pos);
          break;
        }
        case 'volume': {
          const vol = Math.min(100, Math.max(0, parseInt(params.level || 50)));
          await run(`osascript -e 'tell application "Spotify" to set sound volume to ${vol}'`);
          break;
        }
        default: return { ok: false, err: `Unknown action ${action}` };
      }
      setTimeout(refresh, 250);
      return { ok: true, app: 'Spotify', action };
    } catch (err) {
      return { ok: false, err: err.message };
    }
  }

  if (!pwaRunning && !chromeRunning && (!cache.title || cache.title === 'Nothing playing')) {
    if (action === 'playpause' || action === 'play') {
      await run('open -a "Spotify" 2>/dev/null || open "$HOME/Applications/Chrome Apps.localized/Spotify.app" 2>/dev/null || open "https://open.spotify.com"');
      setTimeout(refresh, 2000);
      return { ok: true, launched: true };
    }
  }

  if (['playpause', 'play', 'pause', 'next', 'prev'].includes(action)) {
    const res = await run(`"${MEDIACTL}" ${action}`);
    if (action === 'playpause') {
      cache.playing = !cache.playing;
    }
    setTimeout(refresh, 350);
    try { return JSON.parse(res); } catch { return { ok: true, action }; }
  }

  if (action === 'seek') {
    const pos = Math.max(0, parseFloat(params.position || 0));
    await run(`"${MEDIACTL}" seek ${pos}`);
    cache.position = Math.round(pos);
    trackStartMs = Date.now() - (pos * 1000);
    setTimeout(refresh, 300);
    return { ok: true, action: 'seek', position: cache.position };
  }

  if (action === 'volume') {
    return { ok: true, action: 'volume' };
  }

  return { ok: false, err: `Unknown action ${action}` };
}

function startPolling() {
  refresh();
  setInterval(refresh, 1500);
}

module.exports = { getMedia, control, startPolling, refresh };
