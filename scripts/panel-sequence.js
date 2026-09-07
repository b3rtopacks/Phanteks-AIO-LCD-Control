"use strict";
const jpeg = require("jpeg-js");
const { LcdDisplay, WIDTH, HEIGHT } = require("../src/display");
function solid(r,g,b){const d=Buffer.alloc(WIDTH*HEIGHT*4);for(let i=0;i<d.length;i+=4){d[i]=r;d[i+1]=g;d[i+2]=b;d[i+3]=255;}return jpeg.encode({data:d,width:WIDTH,height:HEIGHT},80).data;}
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const d = new LcdDisplay(); d.open();
  await d.configure({ brightness: 100, flipped: false });
  const steps = [["WHITE",[240,240,240]],["RED",[220,0,0]],["GREEN",[0,180,0]],["WHITE",[240,240,240]]];
  for (const [name, c] of steps) {
    const t = Date.now();
    await d.showEncoded(solid(c[0], c[1], c[2]));
    console.log("  " + name.padEnd(6) + " committed in " + (Date.now()-t) + "ms  - holding 5s");
    await wait(5000);
  }
  d.close();
  console.log("\nsequence: WHITE -> RED -> GREEN -> WHITE");
  // Explicit, because close() fires usbInterface.release() without waiting
  // for its callback: libusb's event thread can outlive the script and keep
  // holding the panel. A script left running this way makes the app report
  // "another program is using the panel - close Phanteks NexLinq", which
  // sends you hunting for a program that is not running.
  process.exit(0);
})().catch(e => { console.log("FAILED:", e.message.split("\n")[0]); process.exit(1); });
