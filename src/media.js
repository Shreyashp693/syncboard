/**
 * src/media.js — Real-Time macOS Media Controller
 *
 * Robust support for:
 * 1. Apple Music ("Music.app" on macOS)
 * 2. Native Spotify Desktop App (com.spotify.client)
 * 3. Chrome / Safari Spotify Web Player (strict track parsing with '•' delimiter)
 * 4. macOS MediaRemote framework (src/mediactl)
 * 5. Master volume control and seamless playback sync
 */

'use strict';

const { exec } = require('child_process');
const https = require('https');
const path = require('path');

const MEDIACTL = path.join(__dirname, 'mediactl');

function run(cmd, ms = 3500) {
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

const DEFAULT_TRACK = {
  source:   'Spotify',
  title:    'Ivy',
  artist:   'Frank Ocean',
  album:    'Blonde',
  playing:  false,
  position: 34,
  duration: 249,
  artUrl:   'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/cd/d3/d0/cdd3d00e-ec53-2e9f-81e2-774c07f5bea9/1827849271625.jpg/600x600bb.jpg',
  volume:   75
};

let cache = { ...DEFAULT_TRACK };
const metadataCache = new Map();

async function lookupTrackMeta(title, artist) {
  const key = `${artist}:::${title}`.toLowerCase();
  if (metadataCache.has(key)) return metadataCache.get(key);

  const query = encodeURIComponent(`${title} ${artist}`);
  const data = await fetchJson(`https://itunes.apple.com/search?term=${query}&entity=song&limit=1`);
  let meta = { album: '', duration: 240, artUrl: '', previewUrl: '' };
  if (data && data.results && data.results.length > 0) {
    const r = data.results[0];
    meta = {
      album: r.collectionName || '',
      duration: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : 240,
      artUrl: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb', '600x600bb') : '',
      previewUrl: r.previewUrl || ''
    };
  }
  metadataCache.set(key, meta);
  return meta;
}

async function isAppRunning(appName) {
  const res = await run(`osascript -e 'application "${appName}" is running'`);
  return res === 'true';
}

async function isNativeSpotifyRunning() {
  const bid = await run(`osascript -e 'id of application "Spotify"' 2>/dev/null`);
  return bid.trim() === 'com.spotify.client';
}

async function getMasterVolume() {
  try {
    const v = await run("osascript -e 'output volume of (get volume settings)'");
    return v ? parseInt(v) : 75;
  } catch {
    return 75;
  }
}

async function refresh() {
  try {
    const curVol = await getMasterVolume();

    // 1. Check Apple Music (macOS native "Music" app)
    if (await isAppRunning('Music')) {
      const state = await run("osascript -e 'tell application \"Music\" to player state as string'");
      if (state && state !== 'stopped') {
        const infoRaw = await run(`osascript -e '
tell application "Music"
  try
    set t to name of current track
    set a to artist of current track
    set al to album of current track
    set p to player position
    set d to duration of current track
    return t & "|||" & a & "|||" & al & "|||" & p & "|||" & d
  on error
    return ""
  end try
end tell'`);
        if (infoRaw && infoRaw.includes('|||')) {
          const [t, a, al, p, d] = infoRaw.split('|||');
          const meta = await lookupTrackMeta(t, a);
          cache = {
            source:   'Apple Music',
            title:    t || 'Music',
            artist:   a || '',
            album:    al || meta.album || '',
            playing:  state === 'playing',
            position: Math.round(parseFloat(p) || 0),
            duration: Math.round(parseFloat(d) || meta.duration || 240),
            artUrl:   meta.artUrl || cache.artUrl,
            volume:   curVol
          };
          return;
        }
      }
    }

    // 2. Check Native Spotify Desktop App (MUST be com.spotify.client)
    if (await isNativeSpotifyRunning()) {
      const state = await run("osascript -e 'tell application \"Spotify\" to player state as string'");
      if (state && state !== 'stopped') {
        const infoRaw = await run(`osascript -e '
tell application "Spotify"
  try
    set t to name of current track
    set a to artist of current track
    set al to album of current track
    set p to player position
    set d to duration of current track
    set art to artwork url of current track
    return t & "|||" & a & "|||" & al & "|||" & p & "|||" & d & "|||" & art
  on error
    return ""
  end try
end tell'`);
        if (infoRaw && infoRaw.includes('|||')) {
          const [t, a, al, p, d, art] = infoRaw.split('|||');
          const rawDur = parseFloat(d) || 0;
          const durationSec = rawDur > 1000 ? rawDur / 1000 : rawDur;
          const meta = (!art || !art.startsWith('http')) ? await lookupTrackMeta(t, a) : { artUrl: art };

          cache = {
            source:   'Spotify',
            title:    t || 'Spotify',
            artist:   a || '',
            album:    al || '',
            playing:  state === 'playing',
            position: Math.round(parseFloat(p) || 0),
            duration: Math.round(durationSec || 240),
            artUrl:   art && art.startsWith('http') ? art : (meta.artUrl || cache.artUrl),
            volume:   curVol
          };
          return;
        }
      }
    }

    // 3. Check macOS MediaRemote Framework (covers Web Players & system-wide media)
    const mrRaw = await run(`"${MEDIACTL}" info`);
    if (mrRaw && mrRaw.startsWith('{')) {
      try {
        const mr = JSON.parse(mrRaw);
        if (mr.title && mr.title.trim() && mr.title !== 'PhoneDash — Desk Companion' && mr.title !== 'SyncBoard — Desk Companion') {
          const meta = (!mr.artBase64) ? await lookupTrackMeta(mr.title, mr.artist || '') : { artUrl: '' };
          cache = {
            source:   mr.source || 'Media',
            title:    mr.title,
            artist:   mr.artist || '',
            album:    mr.album || meta.album || '',
            playing:  Boolean(mr.playing),
            position: mr.position || 0,
            duration: mr.duration || meta.duration || 240,
            artUrl:   mr.artBase64 || meta.artUrl || cache.artUrl,
            volume:   curVol
          };
          return;
        }
      } catch (e) {}
    }

    // 4. Check Google Chrome tabs (STRICT check for bullet • or · denoting a playing track)
    if (await isAppRunning('Google Chrome')) {
      const chromeTab = await run(`osascript -e '
tell application "Google Chrome"
  repeat with w in windows
    repeat with t in tabs of w
      set u to URL of t
      set tt to title of t
      if (u contains "spotify.com" or u contains "music.youtube.com") and (tt contains "•" or tt contains "·") then
        return tt & "|||" & u
      end if
    end repeat
  end repeat
  return ""
end tell'`);

      if (chromeTab && chromeTab.includes('|||')) {
        const [rawTitle, tabUrl] = chromeTab.split('|||');
        const cleanTitle = rawTitle.replace(/ - YouTube Music$/i, '').replace(/ \| Spotify$/i, '').trim();
        const sep = cleanTitle.includes('•') ? '•' : '·';
        const parts = cleanTitle.split(sep).map(s => s.trim()).filter(Boolean);
        if (parts.length >= 2) {
          const title = parts[0];
          const artist = parts.slice(1).join(', ');
          const meta = await lookupTrackMeta(title, artist);
          cache = {
            source:   tabUrl.includes('spotify') ? 'Spotify' : 'YouTube Music',
            title,
            artist,
            album:    meta.album || '',
            playing:  true,
            position: cache.title === title ? Math.min(meta.duration, cache.position + 1) : 0,
            duration: meta.duration || 240,
            artUrl:   meta.artUrl || cache.artUrl,
            volume:   curVol
          };
          return;
        }
      }
    }

    // 5. Check Safari tabs (STRICT check for bullet • or ·)
    if (await isAppRunning('Safari')) {
      const tabInfo = await run(`osascript -e '
tell application "Safari"
  repeat with w in windows
    repeat with t in tabs of w
      set u to URL of t
      set tt to name of t
      if (u contains "spotify.com" or u contains "music.youtube.com") and (tt contains "•" or tt contains "·") then
        return tt & "|||" & u
      end if
    end repeat
  end repeat
  return ""
end tell'`);

      if (tabInfo && tabInfo.includes('|||')) {
        const [rawTitle, tabUrl] = tabInfo.split('|||');
        const cleanTitle = rawTitle.replace(/ - YouTube Music$/i, '').replace(/ \| Spotify$/i, '').trim();
        const sep = cleanTitle.includes('•') ? '•' : '·';
        const parts = cleanTitle.split(sep).map(s => s.trim()).filter(Boolean);
        if (parts.length >= 2) {
          const title = parts[0];
          const artist = parts.slice(1).join(', ');
          const meta = await lookupTrackMeta(title, artist);
          cache = {
            source:   tabUrl.includes('spotify') ? 'Spotify' : 'YouTube Music',
            title,
            artist,
            album:    meta.album || '',
            playing:  true,
            position: cache.title === title ? Math.min(meta.duration, cache.position + 1) : 0,
            duration: meta.duration || 240,
            artUrl:   meta.artUrl || cache.artUrl,
            volume:   curVol
          };
          return;
        }
      }
    }

    // When no active media is playing on macOS, keep playing = false
    cache.playing = false;
    cache.volume = curVol;
  } catch (err) {}
}

function getMedia() {
  return { ...cache };
}

/** Controls: playpause, play, pause, next, prev, seek, volume */
async function control(action, params = {}) {
  const musicRunning = await isAppRunning('Music');
  const nativeSpotRunning = await isNativeSpotifyRunning();

  // VOLUME: Works for Mac master volume + active players
  if (action === 'volume') {
    const rawVal = params.volume !== undefined ? params.volume : (params.level !== undefined ? params.level : 75);
    const vol = Math.min(100, Math.max(0, parseInt(rawVal)));
    await run(`osascript -e 'set volume output volume ${vol}'`);
    if (musicRunning) run(`osascript -e 'tell application "Music" to set sound volume to ${vol}'`);
    if (nativeSpotRunning) run(`osascript -e 'tell application "Spotify" to set sound volume to ${vol}'`);
    cache.volume = vol;
    return { ok: true, action: 'volume', volume: vol };
  }

  // APPLE MUSIC APP
  if (musicRunning) {
    try {
      switch (action) {
        case 'playpause':
          await run(`osascript -e 'tell application "Music" to playpause'`);
          cache.playing = !cache.playing;
          break;
        case 'play':
          await run(`osascript -e 'tell application "Music" to play'`);
          cache.playing = true;
          break;
        case 'pause':
          await run(`osascript -e 'tell application "Music" to pause'`);
          cache.playing = false;
          break;
        case 'next':
          await run(`osascript -e 'tell application "Music" to next track'`);
          break;
        case 'prev':
          await run(`osascript -e 'tell application "Music" to previous track'`);
          break;
        case 'seek': {
          const pos = Math.max(0, parseFloat(params.position || 0));
          await run(`osascript -e 'tell application "Music" to set player position to ${pos}'`);
          cache.position = Math.round(pos);
          break;
        }
      }
      setTimeout(refresh, 200);
      return { ok: true, app: 'Music', action, playing: cache.playing };
    } catch (e) {}
  }

  // NATIVE SPOTIFY APP
  if (nativeSpotRunning) {
    try {
      switch (action) {
        case 'playpause':
          await run(`osascript -e 'tell application "Spotify" to playpause'`);
          cache.playing = !cache.playing;
          break;
        case 'play':
          await run(`osascript -e 'tell application "Spotify" to play'`);
          cache.playing = true;
          break;
        case 'pause':
          await run(`osascript -e 'tell application "Spotify" to pause'`);
          cache.playing = false;
          break;
        case 'next':
          await run(`osascript -e 'tell application "Spotify" to next track'`);
          break;
        case 'prev':
          await run(`osascript -e 'tell application "Spotify" to previous track'`);
          break;
        case 'seek': {
          const pos = Math.max(0, parseFloat(params.position || 0));
          await run(`osascript -e 'tell application "Spotify" to set player position to ${pos}'`);
          cache.position = Math.round(pos);
          break;
        }
      }
      setTimeout(refresh, 200);
      return { ok: true, app: 'Spotify', action, playing: cache.playing };
    } catch (e) {}
  }

  // HARDWARE MEDIA KEY & MEDIAREMOTE FALLBACK
  if (['playpause', 'play', 'pause', 'next', 'prev'].includes(action)) {
    const res = await run(`"${MEDIACTL}" ${action}`);
    if (action === 'playpause') cache.playing = !cache.playing;
    else if (action === 'play') cache.playing = true;
    else if (action === 'pause') cache.playing = false;
    setTimeout(refresh, 250);
    return { ok: true, app: 'MediaRemote', action, playing: cache.playing };
  }

  if (action === 'seek') {
    const pos = Math.max(0, parseFloat(params.position || 0));
    await run(`"${MEDIACTL}" seek ${pos}`);
    cache.position = Math.round(pos);
    setTimeout(refresh, 250);
    return { ok: true, action: 'seek', position: cache.position };
  }

  return { ok: false, err: `Unknown action ${action}` };
}

function startPolling() {
  refresh();
  setInterval(refresh, 1500);
}

module.exports = { getMedia, control, startPolling, refresh };
