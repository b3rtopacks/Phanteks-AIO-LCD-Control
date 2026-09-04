'use strict';
/**
 * Read-only USB descriptor dump for the Phanteks LCD6-HD.
 *
 * Enumeration only — never opens or claims the device, so this is safe to run
 * while Phanteks NexLinq is holding the interfaces.
 *
 * Purpose: verify against the decompiled protocol that the bulk interface really
 * exposes EP 0x83 IN / EP 0x04 OUT, before we write any transport code.
 */

const usb = require('usb');
const { VID, PID, EP_IN, EP_OUT } = require('./protocol');

const CLASS_NAMES = { 0x03: 'HID', 0xff: 'Vendor-specific' };
const XFER = ['Control', 'Isochronous', 'Bulk', 'Interrupt'];

function main() {
  const devices = usb.getDeviceList().filter(
    (d) => d.deviceDescriptor.idVendor === VID && d.deviceDescriptor.idProduct === PID
  );

  if (devices.length === 0) {
    console.error(
      `No device found with VID 0x${VID.toString(16)} / PID 0x${PID.toString(16)}.\n` +
        'Is the cooler plugged in?'
    );
    process.exitCode = 1;
    return;
  }

  for (const device of devices) {
    const d = device.deviceDescriptor;
    console.log('=== Phanteks LCD6-HD ===');
    console.log(`  VID/PID     : 0x${hex(d.idVendor, 4)} / 0x${hex(d.idProduct, 4)}`);
    console.log(`  USB version : 0x${hex(d.bcdUSB, 4)}`);
    console.log(`  Bus/Address : ${device.busNumber}/${device.deviceAddress}`);

    const cfg = device.configDescriptor;
    if (!cfg) {
      console.log('  (no config descriptor available)');
      continue;
    }
    console.log(`  Interfaces  : ${cfg.interfaces.length}`);

    const found = { in: false, out: false };

    for (const alts of cfg.interfaces) {
      for (const iface of alts) {
        const cls = CLASS_NAMES[iface.bInterfaceClass] || `0x${hex(iface.bInterfaceClass, 2)}`;
        console.log(
          `\n  -- Interface ${iface.bInterfaceNumber} (MI_0${iface.bInterfaceNumber}) ` +
            `class=${cls} endpoints=${iface.endpoints.length}`
        );
        for (const ep of iface.endpoints) {
          const dir = ep.bEndpointAddress & 0x80 ? 'IN ' : 'OUT';
          const type = XFER[ep.bmAttributes & 0x03];
          console.log(
            `       EP 0x${hex(ep.bEndpointAddress, 2)}  ${dir}  ${type.padEnd(11)}` +
              ` maxPacket=${ep.wMaxPacketSize}`
          );
          if (ep.bEndpointAddress === EP_IN) found.in = true;
          if (ep.bEndpointAddress === EP_OUT) found.out = true;
        }
      }
    }

    console.log('\n=== Verification against decompiled protocol ===');
    check(`bulk IN  endpoint 0x${hex(EP_IN, 2)}`, found.in);
    check(`bulk OUT endpoint 0x${hex(EP_OUT, 2)}`, found.out);
  }
}

const hex = (n, width) => n.toString(16).padStart(width, '0');
const check = (label, ok) => console.log(`  ${ok ? 'OK  ' : 'MISS'}  ${label}`);

main();
