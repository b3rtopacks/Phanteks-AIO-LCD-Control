"use strict";
/**
 * Which lever actually darkens this panel?
 *
 * Rest mode assumes the config packet's power bit switches the backlight off.
 * That was never confirmed on hardware, and "the panel stays lit when the
 * monitors sleep" is exactly what an inert power bit looks like. This tries
 * both levers in one run so a single sitting settles it: the power bit first,
 * then brightness 0, which is the fallback if the bit does nothing.
 *
 * Only ever sends the ordinary config packet - the same one the brightness
 * slider uses.
 */
const { LcdDisplay } = require("../src/display");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const say = (m) => console.log(`  [+${String(Math.round((Date.now() - t0) / 1000)).padStart(2)}s] ${m}`);

(async () => {
  const d = new LcdDisplay();
  d.open();

  await d.configure({ brightness: 100, power: 1 });
  say("baseline: lit, brightness 100. Watch the panel.");
  await wait(4000);

  say(">>> TEST A: power bit -> 0. Panel should go DARK for 10s.");
  await d.configure({ power: 0 });
  await wait(10000);

  await d.configure({ power: 1 });
  say("power bit -> 1. Panel should be lit again.");
  await wait(5000);

  say(">>> TEST B: brightness -> 0. Panel should go DARK for 10s.");
  await d.configure({ brightness: 0, power: 1 });
  await wait(10000);

  await d.configure({ brightness: 100, power: 1 });
  say("brightness -> 100. Panel restored.");
  await wait(2000);

  d.close();
  console.log("\ndone - which test went dark, A, B, both or neither?");
  // Explicit, because close() fires usbInterface.release() without waiting
  // for its callback: libusb's event thread can outlive the script and keep
  // holding the panel. A script left running this way makes the app report
  // "another program is using the panel - close Phanteks NexLinq", which
  // sends you hunting for a program that is not running.
  process.exit(0);
})().catch((e) => {
  console.log("FAILED:", e.message.split("\n")[0]);
  process.exit(1);
});
