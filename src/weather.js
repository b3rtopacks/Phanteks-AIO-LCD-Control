'use strict';
/**
 * Weather via Open-Meteo.
 *
 * Chosen because it needs no API key, no account and no attribution beacon, and
 * one small request every 15 minutes is negligible - a few hundred bytes.
 *
 * PRIVACY: this is the only outbound network access in the app, it is off by
 * default, and it sends nothing but the coordinates you looked up. There is no
 * IP geolocation: that would hand a third party your address without asking, so
 * the location is typed in and resolved explicitly instead.
 *
 * Responses are untrusted: size-limited, defensively parsed, every field
 * shape-checked, and failures degrade to null rather than throwing.
 */

const https = require('https');

const GEOCODE_HOST = 'geocoding-api.open-meteo.com';
const FORECAST_HOST = 'api.open-meteo.com';

const REQUEST_TIMEOUT_MS = 6000;
const MAX_BYTES = 512 * 1024;

/** Weather is not a fast-moving signal; polling harder would be wasteful. */
const REFRESH_MS = 15 * 60 * 1000;

/** WMO weather codes, condensed to something that fits on a small panel. */
const CONDITIONS = new Map([
  [0, 'Clear'],
  [1, 'Mostly clear'],
  [2, 'Partly cloudy'],
  [3, 'Overcast'],
  [45, 'Fog'],
  [48, 'Rime fog'],
  [51, 'Light drizzle'],
  [53, 'Drizzle'],
  [55, 'Heavy drizzle'],
  [56, 'Freezing drizzle'],
  [57, 'Freezing drizzle'],
  [61, 'Light rain'],
  [63, 'Rain'],
  [65, 'Heavy rain'],
  [66, 'Freezing rain'],
  [67, 'Freezing rain'],
  [71, 'Light snow'],
  [73, 'Snow'],
  [75, 'Heavy snow'],
  [77, 'Snow grains'],
  [80, 'Showers'],
  [81, 'Showers'],
  [82, 'Heavy showers'],
  [85, 'Snow showers'],
  [86, 'Snow showers'],
  [95, 'Thunderstorm'],
  [96, 'Thunderstorm, hail'],
  [99, 'Thunderstorm, hail'],
]);

const describe = (code) => CONDITIONS.get(Number(code)) || 'Unknown';

/** GET JSON over HTTPS. Resolves null on any failure - never throws. */
function getJson(host, path) {
  return new Promise((resolve) => {
    const request = https.get(
      { host, path, timeout: REQUEST_TIMEOUT_MS, headers: { accept: 'application/json' } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        let size = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BYTES) {
            request.destroy();
            resolve(null);
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            resolve(null);
          }
        });
      }
    );
    request.on('timeout', () => {
      request.destroy();
      resolve(null);
    });
    request.on('error', () => resolve(null));
  });
}

const finite = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

/**
 * Resolve a place name to coordinates.
 * @returns {Promise<Array<{name,country,admin1,latitude,longitude}>>}
 */
async function geocode(query) {
  const trimmed = String(query || '').trim();
  if (trimmed.length < 2) return [];

  // The API matches on CITY NAME ONLY: "Bloomington Indiana" returns nothing
  // while "Bloomington" returns it first. People reasonably type the region
  // too, so narrow the query progressively rather than showing no results.
  const attempts = [trimmed];
  if (trimmed.includes(',')) attempts.push(trimmed.split(',')[0].trim());
  if (/\s/.test(trimmed)) attempts.push(trimmed.split(/\s+/)[0]);

  let data = null;
  for (const attempt of attempts) {
    if (attempt.length < 2) continue;
    data = await getJson(
      GEOCODE_HOST,
      `/v1/search?name=${encodeURIComponent(attempt)}&count=5&language=en&format=json`
    );
    if (data && Array.isArray(data.results) && data.results.length) break;
  }
  if (!data || !Array.isArray(data.results)) return [];

  return data.results
    .map((r) => ({
      name: typeof r.name === 'string' ? r.name : '',
      country: typeof r.country === 'string' ? r.country : '',
      admin1: typeof r.admin1 === 'string' ? r.admin1 : '',
      latitude: finite(r.latitude),
      longitude: finite(r.longitude),
    }))
    .filter((r) => r.name && r.latitude != null && r.longitude != null);
}

/** Human label for a geocoding result. */
const placeLabel = (r) =>
  [r.name, r.admin1 && r.admin1 !== r.name ? r.admin1 : null, r.country]
    .filter(Boolean)
    .join(', ');

class Weather {
  constructor() {
    this.current = null;
    this._fetchedAt = 0;
    this._key = null;
  }

  /**
   * Current conditions for the configured place, cached for REFRESH_MS.
   * Always returns immediately from cache; the network call happens at most
   * once every 15 minutes.
   */
  async read({ enabled, latitude, longitude, place } = {}) {
    if (!enabled || latitude == null || longitude == null) {
      this.current = null;
      return null;
    }

    const key = `${latitude},${longitude}`;
    const stale = Date.now() - this._fetchedAt > REFRESH_MS || this._key !== key;
    if (!stale) return this.current;

    this._fetchedAt = Date.now();
    this._key = key;

    // Celsius always; the display unit is applied by the theme, so switching
    // between C and F never needs another request.
    const data = await getJson(
      FORECAST_HOST,
      `/v1/forecast?latitude=${encodeURIComponent(latitude)}` +
        `&longitude=${encodeURIComponent(longitude)}` +
        '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m' +
        '&temperature_unit=celsius&wind_speed_unit=kmh'
    );

    const c = data && data.current;
    if (!c) {
      // Keep the last good reading rather than blanking the widget on a blip.
      return this.current;
    }

    this.current = {
      place: place || '',
      tempC: finite(c.temperature_2m),
      feelsLikeC: finite(c.apparent_temperature),
      humidity: finite(c.relative_humidity_2m),
      windKph: finite(c.wind_speed_10m),
      code: finite(c.weather_code),
      condition: describe(c.weather_code),
    };
    return this.current;
  }
}

module.exports = { Weather, geocode, placeLabel, describe, REFRESH_MS };
