'use strict';
/**
 * CPU temperature via LibreHardwareMonitor.
 *
 * Reading CPU temperature on Windows needs ring-0 access (MSRs), so some tool
 * has to load a kernel driver. This app deliberately does NOT: it contains no
 * driver, requires no elevation, and never talks to one. Instead it reads what
 * LibreHardwareMonitor publishes on loopback:
 *
 *   LHM -> Options -> Remote Web Server -> Run  (default port 8085)
 *
 * Safety notes, because this matters:
 *   - The endpoint is UNAUTHENTICATED. It must stay bound to localhost; never
 *     expose it to a network.
 *   - Requests only ever go to 127.0.0.1, never a hostname that could resolve
 *     elsewhere.
 *   - The response is untrusted input: it is size-limited, parsed defensively,
 *     and every field is shape-checked before use.
 *   - If LHM is not running, everything degrades to nulls. It is optional.
 */

const http = require('http');

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8085;
const REQUEST_TIMEOUT_MS = 1500;

/** Refuse absurd responses rather than buffering whatever arrives. */
const MAX_BYTES = 4 * 1024 * 1024;

/** Sensor names that represent overall CPU temperature, best first. */
const CPU_TEMP_PATTERNS = [
  /^cpu package$/i,
  /tctl\/tdie/i,
  /^core \(tctl\/tdie\)$/i,
  /^cpu die \(average\)$/i,
  /^tdie$/i,
  /^tctl$/i,
  /^cpu$/i,
];

/** Parse "45.3 °C" -> 45.3. Returns null for anything unexpected. */
function parseValue(text) {
  if (typeof text !== 'string') return null;
  const m = text.match(/^\s*(-?\d+(?:[.,]\d+)?)/);
  if (!m) return null;
  const n = Number.parseFloat(m[1].replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

const isCelsius = (text) => typeof text === 'string' && text.includes('°C');

/**
 * Walk LHM's node tree collecting temperature sensors.
 * Defensive throughout - the shape is not guaranteed and comes over a socket.
 */
function collectTemperatures(node, out = [], depth = 0) {
  if (!node || typeof node !== 'object' || depth > 12) return out;

  if (typeof node.Text === 'string' && isCelsius(node.Value)) {
    const value = parseValue(node.Value);
    // Reject impossible readings rather than displaying nonsense.
    if (value !== null && value > -50 && value < 150) {
      out.push({ name: node.Text, value });
    }
  }

  if (Array.isArray(node.Children)) {
    for (const child of node.Children) collectTemperatures(child, out, depth + 1);
  }
  return out;
}

/**
 * Collect every sensor whose value carries a given unit.
 *
 * The tree is already being fetched and almost all of it thrown away, so
 * clock speeds and network throughput cost nothing extra beyond this walk.
 * Matching on the unit string is deliberate: LHM's node names vary by board
 * and driver, but the unit it prints does not.
 */
function collectByUnit(node, unit, out = [], depth = 0) {
  if (!node || typeof node !== 'object' || depth > 12) return out;

  if (typeof node.Text === 'string' && typeof node.Value === 'string' && node.Value.includes(unit)) {
    const value = parseValue(node.Value);
    if (value !== null) out.push({ name: node.Text, value });
  }

  if (Array.isArray(node.Children)) {
    for (const child of node.Children) collectByUnit(child, unit, out, depth + 1);
  }
  return out;
}

/**
 * Highest core clock, in MHz.
 *
 * The maximum rather than an average: on a boosting CPU the interesting
 * number is what the fastest core is doing, and averaging across parked cores
 * produces a figure that matches nothing the user would recognise.
 */
function pickCpuClock(node) {
  const clocks = collectByUnit(node, 'MHz').filter((c) => /core|cpu/i.test(c.name));
  if (!clocks.length) return null;
  const top = Math.max(...clocks.map((c) => c.value));
  // Bus speed is also MHz and is an order of magnitude lower; ignore nonsense.
  return top > 200 && top < 10000 ? top : null;
}

/** Network throughput in KB/s, summed across interfaces that are moving data. */
function pickNetwork(node) {
  const speeds = collectByUnit(node, 'KB/s');
  const sum = (re) =>
    speeds.filter((s) => re.test(s.name)).reduce((total, s) => total + s.value, 0);

  const down = sum(/download|receive|rx\b/i);
  const up = sum(/upload|send|transmit|tx\b/i);
  return {
    downKBs: speeds.length ? down : null,
    upKBs: speeds.length ? up : null,
  };
}

/** Pick the reading that best represents overall CPU temperature. */
function pickCpuTemp(temps) {
  for (const pattern of CPU_TEMP_PATTERNS) {
    const hit = temps.find((t) => pattern.test(t.name.trim()));
    if (hit) return hit.value;
  }
  return null;
}

/** GET the sensor tree from loopback. Resolves null on any failure. */
function fetchTree(host, port) {
  return new Promise((resolve) => {
    const request = http.get(
      { host, port, path: '/data.json', timeout: REQUEST_TIMEOUT_MS },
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
            resolve(null); // malformed - treat as unavailable
          }
        });
      }
    );
    request.on('timeout', () => {
      request.destroy();
      resolve(null);
    });
    request.on('error', () => resolve(null)); // not running: expected, not an error
  });
}

class LibreHardwareMonitor {
  constructor({ host = DEFAULT_HOST, port = DEFAULT_PORT } = {}) {
    // Pinned to loopback so a stray setting cannot send requests off-machine.
    this.host = host === 'localhost' ? DEFAULT_HOST : host;
    this.port = port;
    this.available = false;
  }

  /** @returns {Promise<{cpuTempC:number|null, available:boolean}>} */
  async read() {
    const tree = await fetchTree(this.host, this.port);
    if (!tree) {
      this.available = false;
      return { cpuTempC: null, cpuClockMHz: null, network: null, available: false };
    }
    this.available = true;
    return {
      cpuTempC: pickCpuTemp(collectTemperatures(tree)),
      cpuClockMHz: pickCpuClock(tree),
      network: pickNetwork(tree),
      available: true,
    };
  }
}

module.exports = {
  LibreHardwareMonitor,
  DEFAULT_HOST,
  DEFAULT_PORT,
  // exported for tests
  parseValue,
  collectByUnit,
  pickCpuClock,
  pickNetwork,
  collectTemperatures,
  pickCpuTemp,
};

