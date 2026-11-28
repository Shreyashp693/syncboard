/**
 * PhoneDash — server.js (main entry)
 *
 * Architecture
 * ───────────
 * • Express HTTP server on PORT (default 3000)
 * • WebSocket server on the same port for real-time push
 * • Background modules (stats / media / weather) collect data async
 *   and push to all connected clients every few seconds
 * • Clients: any phone browser over WiFi, or USB (see connect.sh)
 *
 * Extending
 * ─────────
 * src/stats.js    — add new macOS metrics
 * src/media.js    — add more media app support (VLC, etc.)
 * src/weather.js  — change city / add forecast support
 * src/controls.js — add more system actions
 * public/index.html — the phone UI
 */

'use strict';

// ─── Error & Signal safety (must be first) ──────────────────────────────────
process.on('uncaughtException', err => console.error('[crash prevented]', err.message));
process.on('unhandledRejection', err => console.error('[rejection]', err));
process.on('SIGHUP', () => {
  // Prevent terminal exit from killing background daemon
  console.log('[SIGHUP received] ignoring to keep PhoneDash active');
});

const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const QRCode = require('qrcode');
const os = require('os');

const stats = require('./src/stats');
const media = require('./src/media');
const weather = require('./src/weather');
const controls = require('./src/controls');
const lyrics = require('./src/lyrics');

const PORT = parseInt(process.env.PORT || '3000');

// ─── Get local IP ─────────────────────────────────────────────────────────────
function getLocalIP() {
  for (const iface of Object.values(os.networkInterfaces())) {
    for (const info of iface) {
      if (info.family === 'IPv4' && !info.internal) return info.address;
    }
  }
  return '127.0.0.1';
}

const LOCAL_IP = getLocalIP();

// ─── Express + WebSocket setup ────────────────────────────────────────────────
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── Start all background pollers ─────────────────────────────────────────────
stats.startPolling();
media.startPolling();
weather.startPolling();

// ─── WebSocket: broadcast helpers ────────────────────────────────────────────
function broadcast(type, payload) {
  const msg = JSON.stringify({ type, payload });
  for (const ws of wss.clients) {
    try { if (ws.readyState === 1) ws.send(msg); } catch { }
  }
}

// Push loops — data already cached by pollers, so these never block
setInterval(() => broadcast('stats', stats.getStats()), 3000);
setInterval(() => broadcast('media', media.getMedia()), 2500);
setInterval(() => broadcast('weather', weather.getWeather()), 30000);

// ─── WebSocket: per-client init ───────────────────────────────────────────────
wss.on('connection', (ws, req) => {
  const clientIP = req.socket.remoteAddress || 'unknown';
  console.log(`[ws] connected: ${clientIP}  clients: ${wss.clients.size}`);

  // Send full state immediately on connect
  try {
    ws.send(JSON.stringify({
      type: 'init',
      payload: {
        stats: stats.getStats(),
        media: media.getMedia(),
        weather: weather.getWeather(),
        server: { ip: LOCAL_IP, port: PORT },
      }
    }));
  } catch { }

  ws.on('message', raw => {
    try {
      const { type } = JSON.parse(raw.toString());
      if (type === 'ping') ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
    } catch { }
  });

  ws.on('error', () => { });
  ws.on('close', () => console.log(`[ws] disconnected: ${clientIP}  clients: ${wss.clients.size}`));
});

// ─── REST API ─────────────────────────────────────────────────────────────────

/** GET /api/init — full initial state (for HTTP-only clients) */
app.get('/api/init', async (req, res) => {
  res.json({
    stats: stats.getStats(),
    media: media.getMedia(),
    weather: weather.getWeather(),
    server: { ip: LOCAL_IP, port: PORT },
  });
});

app.get('/api/stats', (req, res) => res.json(stats.getStats()));
app.get('/api/state', (req, res) => res.json({ ok: true, stats: stats.getStats(), media: media.getMedia() }));
app.get('/api/media', (req, res) => res.json(media.getMedia()));
app.get('/api/weather', (req, res) => res.json(weather.getWeather()));

/** GET /api/lyrics — synced LRC lyrics */
app.get('/api/lyrics', async (req, res) => {
  let { artist, track } = req.query;
  if (!artist || !track) {
    const cur = media.getMedia();
    artist = artist || cur.artist;
    track = track || cur.title;
  }
  const result = await lyrics.fetchLyrics(artist, track);
  if (!result) return res.status(404).json({ error: 'Lyrics not found' });
  res.json(result);
});

/** POST /api/media/:action — playpause | next | prev | seek | volume */
app.post('/api/media/:action', async (req, res) => {
  const result = await media.control(req.params.action, req.body || {});
  broadcast('media', media.getMedia());
  res.json(result);
});

/** POST /api/volume  body: { level: 0–100 } */
app.post('/api/volume', async (req, res) => {
  const level = req.body.level !== undefined ? req.body.level : req.body.volume;
  const result = await media.control('volume', { level: level ?? 75 });
  broadcast('media', media.getMedia());
  res.json(result);
});

/** POST /api/mute/toggle */
app.post('/api/mute/toggle', async (req, res) => {
  res.json(await controls.toggleMute());
});

/** POST /api/launch  body: { app: "Safari" } */
app.post('/api/launch', async (req, res) => {
  const { app: appName } = req.body;
  if (!appName) return res.status(400).json({ ok: false, err: 'Missing app name' });
  res.json(await controls.launchApp(appName));
});

/** POST /api/lock — sleep display */
app.post('/api/lock', async (req, res) => {
  res.json(await controls.lockScreen());
});

/** POST /api/desktop — toggle Mission Control / show desktop */
app.post('/api/desktop', async (req, res) => {
  res.json(await controls.toggleDesktop());
});

/** POST /api/snip — trigger area screenshot */
app.post('/api/snip', async (req, res) => {
  res.json(await controls.snip(req.body.mode || 'interactive'));
});

/** POST /api/screenshot — returns PNG image */
app.post('/api/screenshot', async (req, res) => {
  const buf = await controls.screenshot();
  if (!buf) return res.status(500).json({ ok: false });
  res.setHeader('Content-Type', 'image/png');
  res.send(buf);
});

/** GET /api/qr — QR code image of the WiFi dashboard URL */
app.get('/api/qr', async (req, res) => {
  const url = `http://${LOCAL_IP}:${PORT}`;
  const png = await QRCode.toBuffer(url, { width: 300, margin: 2, color: { dark: '#2dd4bf', light: '#0b0d14' } });
  res.setHeader('Content-Type', 'image/png');
  res.send(png);
});

/** GET /api/info — server info (IP, port, platform) */
app.get('/api/info', (req, res) => {
  res.json({
    ip: LOCAL_IP,
    port: PORT,
    platform: process.platform,
    hostname: os.hostname(),
    node: process.version,
    url_wifi: `http://${LOCAL_IP}:${PORT}`,
    url_usb: `http://localhost:${PORT}`,
  });
});

// ─── Start listening ──────────────────────────────────────────────────────────
server.listen(PORT, '0.0.0.0', () => {
  const wifiURL = `http://${LOCAL_IP}:${PORT}`;
  console.log('\n╔══════════════════════════════════════════╗');
  console.log('║          📱  S Y N C B O A R D           ║');
  console.log('╠══════════════════════════════════════════╣');
  console.log(`║  Mac (browser)  → http://127.0.0.1:${PORT}  ║`);
  console.log(`║  WiFi (phone)   → ${wifiURL.padEnd(24)}║`);
  console.log(`║  USB (Android)  → run ./connect.sh       ║`);
  console.log(`║  USB (iPhone)   → run ./connect.sh       ║`);
  console.log('╚══════════════════════════════════════════╝\n');
  // Print WiFi URL as QR to terminal too
  QRCode.toString(wifiURL, { type: 'terminal', small: true }, (err, str) => {
    if (!err) { console.log('  Scan to open on phone:\n'); console.log(str); }
  });
});
