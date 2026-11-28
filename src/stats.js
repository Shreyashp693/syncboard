/**
 * src/stats.js — Async macOS system stats and process collector
 *
 * All commands run via non-blocking child_process.exec with timeouts.
 * Caches metrics safely and broadcasts to WebSocket clients.
 */

'use strict';

const { exec } = require('child_process');

function run(cmd, timeoutMs = 4000) {
  return new Promise(resolve => {
    exec(cmd, { timeout: timeoutMs }, (err, stdout) => {
      resolve(err ? '' : (stdout || '').trim());
    });
  });
}

const cache = {
  cpu_pct:       12,
  gpu_pct:       0,
  temp_c:        46,
  chip:          'Apple M1',
  ram_used_gb:   5.8,
  ram_total_gb:  8.0,
  ram_pct:       72,
  vram_used_gb:  1.2,
  vram_total_gb: 8.0,
  disk_used_gb:  180,
  disk_total_gb: 228,
  disk_pct:      79,
  batt_pct:      100,
  batt_state:    'charged',
  batt_charging: true,
  volume:        50,
  muted:         false,
  net_ssid:      'Wi-Fi',
  net_ip:        '10.79.169.212',
  net_in_kb:     55,
  net_out_kb:    12,
  ping_ms:       23,
  uptime_str:    'Up 2 h 40 min',
  total_procs:   480,
  total_apps:    32,
  top_cpu:       [],
  top_ram:       [],
};

// ─── Network Delta Tracker ──────────────────────────────────
let prevNetTime = Date.now();
let prevInBytes = 0;
let prevOutBytes = 0;

async function refreshNetworkSpeed() {
  try {
    const out = await run("netstat -ib -I en0 2>/dev/null | tail -1 | awk '{print $7, $10}'");
    const [inStr, outStr] = out.split(/\s+/);
    const inB = parseInt(inStr) || 0;
    const outB = parseInt(outStr) || 0;
    const now = Date.now();
    const dt = (now - prevNetTime) / 1000;

    if (prevInBytes > 0 && dt > 0.5) {
      const inDiff = Math.max(0, inB - prevInBytes);
      const outDiff = Math.max(0, outB - prevOutBytes);
      cache.net_in_kb = Math.round(inDiff / dt / 1024);
      cache.net_out_kb = Math.round(outDiff / dt / 1024);
    }
    prevInBytes = inB;
    prevOutBytes = outB;
    prevNetTime = now;
  } catch (e) {}
}

// ─── CPU & Hardware Utilization ─────────────────────────────
async function refreshCpu() {
  try {
    const out = await run("iostat -c 2 -w 1 disk0 2>/dev/null | tail -1 | awk '{printf \"%.1f\", $3+$4}'");
    const v = parseFloat(out);
    if (!isNaN(v) && v >= 0) cache.cpu_pct = Math.min(100, Math.round(v));
  } catch (e) {}
}

// ─── RAM & Unified Memory ────────────────────────────────────
async function refreshRam() {
  try {
    const [memsize, vmstat] = await Promise.all([
      run('sysctl -n hw.memsize'),
      run('vm_stat'),
    ]);
    const totalBytes = parseInt(memsize) || 8589934592;
    let free = 0, spec = 0;
    for (const line of vmstat.split('\n')) {
      const m = line.match(/"?([^":]+)"?:\s+(\d+)\./);
      if (!m) continue;
      const k = m[1].trim();
      if (k === 'Pages free')        free = parseInt(m[2]);
      if (k === 'Pages speculative') spec = parseInt(m[2]);
    }
    const usedBytes = Math.max(0, totalBytes - (free + spec) * 4096);
    cache.ram_total_gb = Math.round((totalBytes / 1073741824) * 10) / 10;
    cache.ram_used_gb  = Math.round((usedBytes  / 1073741824) * 10) / 10;
    cache.ram_pct      = Math.min(100, Math.round((usedBytes / totalBytes) * 100));
  } catch (e) {}
}

// ─── Disk Space ──────────────────────────────────────────────
async function refreshDisk() {
  try {
    const line = await run("df -Pk /System/Volumes/Data 2>/dev/null | tail -1 || df -Pk / | tail -1");
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 4) {
      const total = parseInt(parts[1]) * 1024;
      const used  = parseInt(parts[2]) * 1024;
      cache.disk_total_gb = Math.round((total / 1073741824) * 10) / 10;
      cache.disk_used_gb  = Math.round((used  / 1073741824) * 10) / 10;
      cache.disk_pct      = Math.min(100, Math.round((used / total) * 100));
    }
  } catch (e) {}
}

// ─── Battery & Power ─────────────────────────────────────────
async function refreshBattery() {
  try {
    const out = await run('pmset -g batt');
    const m = out.match(/(\d+)%;\s*([^;]+);/);
    if (m) {
      cache.batt_pct      = parseInt(m[1]);
      cache.batt_state    = m[2].trim().toLowerCase();
      cache.batt_charging = ['charging', 'charged', 'ac attached'].includes(cache.batt_state);
    }
  } catch (e) {}
}

// ─── Audio Volume ────────────────────────────────────────────
async function refreshAudio() {
  try {
    const [vol, muted] = await Promise.all([
      run("osascript -e 'output volume of (get volume settings)'"),
      run("osascript -e 'output muted of (get volume settings)'"),
    ]);
    if (vol) cache.volume = parseInt(vol) || 50;
    cache.muted = muted === 'true';
  } catch (e) {}
}

// ─── Network Info (IP & SSID) ────────────────────────────────
async function refreshNetwork() {
  try {
    const [ssid, ip] = await Promise.all([
      run("networksetup -getairportnetwork en0 2>/dev/null | awk -F': ' '{print $2}'"),
      run("ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null"),
    ]);
    if (ssid) cache.net_ssid = ssid;
    if (ip) cache.net_ip = ip;
  } catch (e) {}
}

// ─── Uptime ──────────────────────────────────────────────────
async function refreshUptime() {
  try {
    const out = await run("sysctl -n kern.boottime | awk -F'[= ,]' '{print $6}'");
    const boot = parseInt(out);
    if (boot > 0) {
      const diff = Math.floor(Date.now() / 1000) - boot;
      const hours = Math.floor(diff / 3600);
      const mins = Math.floor((diff % 3600) / 60);
      cache.uptime_str = `Up ${hours} h ${mins} min`;
    }
  } catch (e) {}
}

// ─── Top Processes (CPU & RAM) ──────────────────────────────
function cleanProcName(comm) {
  if (!comm) return 'Process';
  if (comm.includes('Antigravity IDE')) return 'Antigravity IDE';
  if (comm.includes('Google Chrome')) return 'Google Chrome';
  if (comm.includes('Creative Cloud') || comm.includes('CCXProcess')) return 'Creative Cloud';
  if (comm.includes('PhoneBox')) return 'PhoneBox';
  if (comm.includes('WhatsApp')) return 'WhatsApp';
  if (comm.includes('Code')) return 'VS Code';
  if (comm.includes('Spotify')) return 'Spotify';
  if (comm.includes('Safari')) return 'Safari';
  if (comm.includes('Finder')) return 'Finder';
  if (comm.includes('WindowServer')) return 'WindowServer';
  if (comm.includes('trustd')) return 'trustd';
  if (comm.includes('syspolicyd')) return 'syspolicyd';
  if (comm.includes('coreaudiod')) return 'coreaudiod';
  const parts = comm.split('/');
  return parts[parts.length - 1] || 'Process';
}

async function refreshProcesses() {
  try {
    const [cpuRaw, memRaw, countRaw] = await Promise.all([
      run("ps -A -o pid,%cpu,%mem,comm -r 2>/dev/null | head -11"),
      run("ps -A -o pid,%cpu,%mem,comm -m 2>/dev/null | head -11"),
      run("ps -A 2>/dev/null | wc -l"),
    ]);

    cache.total_procs = parseInt(countRaw) || 480;

    const parseLines = (raw) => {
      const lines = raw.split('\n').slice(1);
      return lines.map(line => {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 4) return null;
        const pid = parts[0];
        const cpu = parseFloat(parts[1]) || 0;
        const mem = parseFloat(parts[2]) || 0;
        const comm = parts.slice(3).join(' ');
        const name = cleanProcName(comm);
        const memMb = Math.round((mem / 100) * (cache.ram_total_gb * 1024));
        return { pid, name, cpu, mem, memMb };
      }).filter(Boolean);
    };

    cache.top_cpu = parseLines(cpuRaw);
    cache.top_ram = parseLines(memRaw);
  } catch (e) {}
}

// ─── Public API ──────────────────────────────────────────────
function getStats() {
  return { ...cache };
}

function startPolling() {
  refreshCpu();
  refreshNetworkSpeed();
  setTimeout(refreshRam, 200);
  setTimeout(refreshDisk, 400);
  setTimeout(refreshBattery, 600);
  setTimeout(refreshAudio, 800);
  setTimeout(refreshNetwork, 1000);
  setTimeout(refreshUptime, 1200);
  setTimeout(refreshProcesses, 1500);

  setInterval(refreshNetworkSpeed, 2000); // Network speed delta every 2 s
  setInterval(refreshCpu, 3500);          // CPU every 3.5 s
  setInterval(refreshProcesses, 4000);    // Processes every 4 s
  setInterval(refreshRam, 5000);          // RAM every 5 s
  setInterval(refreshBattery, 10000);     // Battery every 10 s
  setInterval(refreshDisk, 30000);        // Disk every 30 s
  setInterval(refreshNetwork, 15000);     // Network every 15 s
  setInterval(refreshUptime, 60000);      // Uptime every 60 s
}

module.exports = { getStats, startPolling };
