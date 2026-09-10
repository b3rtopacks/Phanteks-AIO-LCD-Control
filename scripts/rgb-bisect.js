'use strict';
/**
 * Find out which running service, if any, is blocking lighting writes.
 *
 * MUST BE RUN FROM AN ADMINISTRATOR PROMPT - stopping a service needs it.
 *
 * Why this exists: the failure signature ("write it, read it back, get the old
 * value") is produced identically by a kernel-driver conflict and by another
 * program re-asserting its own colours. Guessing between them cost days. This
 * stops one candidate at a time, attempts a real write, reads it back, and
 * says which one - if any - lets the colour stick.
 *
 * SAFETY
 *   - Only the vendor lighting/sensor services listed below are ever touched.
 *   - Everything stopped is started again before this exits, including on
 *     Ctrl-C or a crash.
 *   - MsIo is deliberately NOT in the list: MSI Center reaches the board
 *     through it, so stopping it would remove the thing we are testing against.
 *   - The colour is put back at the end if a write ever succeeded.
 */
const { execFileSync } = require('child_process');
const { MysticLight } = require('../src/rgb');

/** Ordered most-likely first. Nothing outside this list is touched. */
const CANDIDATES = [
  { name: 'Mystic_Light_Service', why: "MSI's own lighting service" },
  { name: 'LightKeeperService', why: 'MSI LightKeeper' },
  { name: 'MSI_Case_Service', why: 'MSI case lighting' },
  { name: 'CorsairService', why: "iCUE's background service" },
  { name: 'PawnIO', why: 'ring-0 driver, the long-running theory' },
];

/** A colour nothing is likely to already be showing, so a match means ours. */
const PROBE = '#1e6fff';

const sc = (verb, name) => {
  try {
    return { ok: true, out: execFileSync('sc.exe', [verb, name], {
      encoding: 'utf8', timeout: 15000, windowsHide: true,
    }) };
  } catch (err) {
    return { ok: false, out: (err.stdout || '') + (err.message || '') };
  }
};

const state = (name) => {
  const r = sc('query', name);
  if (!r.ok) return 'absent';
  const m = r.out.match(/STATE\s+:\s+\d+\s+(\w+)/i);
  return m ? m[1].toUpperCase() : 'unknown';
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** S-1-16-12288 is the High Mandatory Level group an elevated token carries. */
function isElevated() {
  try {
    const whoami = require('path').join(
      process.env.SystemRoot || 'C:' + require('path').sep + 'Windows',
      'System32',
      'whoami.exe'
    );
    const out = execFileSync(whoami, ['/groups'], {
      encoding: 'utf8', timeout: 10000, windowsHide: true,
    });
    return out.includes('S-1-16-12288');
  } catch {
    return false;
  }
}

/** Write the probe colour and report whether it actually stuck. */
function writeSticks(light) {
  const result = light.apply(PROBE);
  if (result.ok) return { stuck: true };
  if (result.rejected) return { stuck: false, why: 'read-back gave the old value' };
  return { stuck: false, why: result.error || 'write failed' };
}

(async () => {
  if (process.platform !== 'win32') {
    console.log('Windows only.');
    return;
  }

  /*
   * Fail early rather than grinding through every service reporting
   * "access denied" as though it were a result.
   *
   * Checked by group membership, not by trying a command: `sc query` works
   * perfectly well without elevation - it is only `sc stop` that does not -
   * so probing with a query said "elevated" every time.
   */
  if (!isElevated()) {
    console.log('This needs an administrator prompt - stopping a service does.');
    console.log('');
    console.log('  Right-click Start > Terminal (Admin), then run:');
    console.log('    node "' + __filename + '"');
    process.exitCode = 1;
    return;
  }

  const light = new MysticLight();
  if (!light.detect()) {
    console.log('No Mystic Light controller found.');
    process.exitCode = 1;
    return;
  }

  const before = light.read();
  const original = before && before.zones && before.zones[0] && before.zones[0].colour;
  console.log(`Controller: ${before.product} - ${before.zones.length} zones`);
  console.log(`Current colour: ${original}`);
  console.log(`Probe colour:   ${PROBE}\n`);

  const stopped = [];
  const restore = () => {
    for (const name of [...stopped].reverse()) {
      process.stdout.write(`  restarting ${name} ... `);
      const r = sc('start', name);
      console.log(r.ok || /already running/i.test(r.out) ? 'ok' : 'FAILED - start it yourself');
    }
  };
  process.on('SIGINT', () => { console.log('\ninterrupted'); restore(); process.exit(130); });

  try {
    // Baseline: confirm it really is failing right now.
    const base = writeSticks(light);
    console.log(`Baseline write with everything running: ${base.stuck ? 'STUCK (nothing is blocking it)' : 'blocked - ' + base.why}`);
    if (base.stuck) {
      console.log('\nLighting is working. Nothing to bisect.');
      return;
    }

    let culprit = null;
    // A candidate that would not stop has NOT been ruled out, and reporting
    // "none of them" while one went untested is exactly the overclaiming
    // this script exists to prevent.
    const untested = [];
    const ruledOut = [];
    for (const c of CANDIDATES) {
      const was = state(c.name);
      if (was !== 'RUNNING') {
        console.log(`\n${c.name} (${c.why}): ${was.toLowerCase()}, skipping`);
        continue;
      }

      process.stdout.write(`\nStopping ${c.name} (${c.why}) ... `);
      const r = sc('stop', c.name);
      if (!r.ok && !/not started/i.test(r.out)) {
        const line = r.out.trim().split(String.fromCharCode(10))[0];
        console.log('could not stop:', line);
        // 1052 is ERROR_INVALID_SERVICE_CONTROL: the driver registers no
        // unload routine, so once loaded it stays until the machine restarts.
        const noUnload = /1052/.test(r.out);
        untested.push({
          name: c.name,
          reason: noUnload ? 'refuses to stop - no unload routine' : line,
        });
        continue;
      }
      stopped.push(c.name);
      await wait(1500); // let it actually release

      const test = writeSticks(light);
      console.log(test.stuck ? 'COLOUR STUCK' : `still blocked (${test.why})`);
      if (test.stuck) { culprit = c; break; }
      ruledOut.push(c.name);
    }

    console.log('\n' + '-'.repeat(58));
    if (culprit) {
      console.log(`ANSWER: ${culprit.name} was blocking lighting writes.`);
      console.log(`        (${culprit.why})`);
      console.log('\nWith it stopped, set the colours you want - they live in the');
      console.log('controller, so they persist once written.');
    } else if (untested.length) {
      console.log('ANSWER: inconclusive - a candidate could not be tested.');
      if (ruledOut.length) {
        console.log('');
        console.log('  Ruled out (stopped, write still blocked):');
        for (const name of ruledOut) console.log('    ' + name);
      }
      console.log('');
      console.log('  NOT tested:');
      for (const u of untested) console.log('    ' + u.name + ' - ' + u.reason);
      console.log('');
      console.log('A driver with no unload routine cannot be dropped while Windows is');
      console.log('running, and this one loads again at every boot. The only way to');
      console.log('test it is to remove it and cold-restart:');
      console.log('');
      console.log('  1. "C:\\Program Files\\PawnIO\\uninstall.exe"');
      console.log('  2. Start > Restart   (NOT Shut down - Fast Startup restores it)');
      console.log('  3. Run this again, or press Apply in the app.');
    } else {
      console.log('ANSWER: none of them. Every candidate was stopped and the');
      console.log('        controller still refused the write, so this is not');
      console.log('        another program holding the lighting.');
      console.log('');
      console.log('That points at the board itself, and the remaining lever is a full');
      console.log('power cycle: PSU switch off or unplugged, power button held ~10s,');
      console.log('wait 30s. A warm restart does not clear the controller.');
    }
    console.log('-'.repeat(58));

    if (original && culprit) {
      console.log(`\nPutting the original colour (${original}) back.`);
      light.apply(original);
    }
  } finally {
    if (stopped.length) {
      console.log('\nRestoring services:');
      restore();
    }
    console.log('\nDone.');
  }
})().catch((e) => {
  console.log('FAILED:', e.message.split('\n')[0]);
  process.exitCode = 1;
});
