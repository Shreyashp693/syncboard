/**
 * src/weather.js — Weather via Open-Meteo (Pune, cached 10 min)
 *
 * Uses the native fetch API (Node ≥ 18).
 * Extend this to accept lat/lon from client settings.
 */

'use strict';

const WMO = {
  0:'Clear',1:'Mostly Clear',2:'Partly Cloudy',3:'Overcast',
  45:'Foggy',48:'Foggy',51:'Drizzle',53:'Drizzle',55:'Drizzle',
  61:'Rain',63:'Rain',65:'Heavy Rain',71:'Snow',73:'Snow',75:'Heavy Snow',
  80:'Showers',81:'Showers',82:'Heavy Showers',
  95:'Thunderstorm',96:'Thunderstorm',99:'Thunderstorm',
};

let cache = { temp: 32, humidity: 32, condition: 'Clear', city: 'Pune' };
let lastFetch = 0;
const TTL = 10 * 60 * 1000; // 10 minutes

// Config — extend to read from settings.json
const CONFIG = { lat: 18.5204, lon: 73.8567, city: 'Pune' };

async function fetchWeather() {
  if (Date.now() - lastFetch < TTL) return cache;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${CONFIG.lat}&longitude=${CONFIG.lon}&current=temperature_2m,relative_humidity_2m,weather_code&timezone=auto`;
    const res  = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = await res.json();
    const c    = data.current;
    cache = {
      temp:      Math.round(c.temperature_2m),
      humidity:  c.relative_humidity_2m,
      condition: WMO[c.weather_code] || 'Clear',
      city:      CONFIG.city,
    };
    lastFetch = Date.now();
  } catch { /* return cached */ }
  return cache;
}

function getWeather() { return { ...cache }; }

function startPolling() {
  fetchWeather();
  setInterval(fetchWeather, TTL);
}

module.exports = { fetchWeather, getWeather, startPolling };
