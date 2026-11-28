/**
 * src/lyrics.js — Synced Lyrics Provider
 *
 * Fetches real-time time-synced (LRC) lyrics from LRCLIB & lyrics.ovh
 * Caches results in memory for instant delivery.
 */

'use strict';

const cache = new Map();

/** Parse LRC formatted timestamp "[mm:ss.xx] text" into seconds */
function parseLrc(lrcText) {
  if (!lrcText) return [];
  const lines = lrcText.split('\n');
  const result = [];

  for (const line of lines) {
    const match = line.match(/\[(\d{2}):(\d{2}(?:\.\d+)?)\](.*)/);
    if (match) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseFloat(match[2]);
      const text = match[3].trim();
      const timeSec = minutes * 60 + seconds;
      if (text) {
        result.push({ time: Math.round(timeSec * 100) / 100, text });
      }
    }
  }

  return result.sort((a, b) => a.time - b.time);
}

async function fetchLyrics(artist, track) {
  if (!artist || !track) return null;
  const key = `${artist.toLowerCase().trim()}:::${track.toLowerCase().trim()}`;
  if (cache.has(key)) return cache.get(key);

  // Clean track name (e.g. remove " - Remastered", "(feat. ...)")
  const cleanTrack = track.replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\s*-\s*.*$/, '').trim();
  const cleanArtist = artist.replace(/\s*,.*$/, '').replace(/\s*feat\..*$/i, '').trim();

  try {
    const url = `https://lrclib.net/api/get?artist_name=${encodeURIComponent(cleanArtist)}&track_name=${encodeURIComponent(cleanTrack)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'PhoneDash/1.0.0 (https://github.com)' },
      signal: AbortSignal.timeout(5000)
    });

    if (res.ok) {
      const data = await res.json();
      let lines = [];
      let isSynced = false;

      if (data.syncedLyrics) {
        lines = parseLrc(data.syncedLyrics);
        isSynced = lines.length > 0;
      }

      if (!isSynced && data.plainLyrics) {
        lines = data.plainLyrics.split('\n').filter(l => l.trim()).map((text, i) => ({
          time: i * 5, // approximate
          text: text.trim()
        }));
      }

      if (lines.length > 0) {
        const payload = {
          synced: isSynced,
          lines,
          plain: data.plainLyrics || '',
          artist: data.artistName || artist,
          track: data.trackName || track
        };
        cache.set(key, payload);
        return payload;
      }
    }
  } catch (err) {
    // console.warn('[lyrics lrclib error]', err.message);
  }

  // Fallback: lyrics.ovh
  try {
    const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(cleanArtist)}/${encodeURIComponent(cleanTrack)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const data = await res.json();
      if (data.lyrics) {
        const lines = data.lyrics.split('\n').filter(l => l.trim()).map((text, i) => ({
          time: i * 5,
          text: text.trim()
        }));
        const payload = {
          synced: false,
          lines,
          plain: data.lyrics,
          artist,
          track
        };
        cache.set(key, payload);
        return payload;
      }
    }
  } catch (err) {}

  return null;
}

module.exports = { fetchLyrics, parseLrc };
