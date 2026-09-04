'use strict';
/**
 * Transport for the Phanteks LCD6-HD.
 *
 * Owns both interfaces: the HID control channel (MI_01) and the WinUSB bulk
 * media channel (MI_00). Mirrors the flow in LibPhanteks/Lcd6hdMaster.cs.
 *
 * NOTE: only one process can hold these interfaces. Phanteks NexLinq must be
 * closed before this will open.
 */

const usb = require('usb');
const HID = require('node-hid');
const P = require('./protocol');

/** HID reports include the report-ID byte; MI_01's OUT endpoint is 1024B. */
const DEFAULT_HID_REPORT_LENGTH = 1025;

/** Bulk ACK timeout, matching the 3000ms used by ReadVideoData. */
const ACK_TIMEOUT_MS = 3000;

class LcdDevice {
  constructor(options = {}) {
    this.hidReportLength = options.hidReportLength || DEFAULT_HID_REPORT_LENGTH;
    this.usbDevice = null;
    this.usbInterface = null;
    this.epIn = null;
    this.epOut = null;
    this.hid = null;
    this.hidInfo = null;
  }

  get isOpen() {
    return Boolean(this.usbDevice && this.hid);
  }

  /** Open both interfaces. Throws with actionable text if either is unavailable. */
  open() {
    this._openHid();
    try {
      this._openUsb();
    } catch (err) {
      this._closeHid();
      throw err;
    }
    return this;
  }

  _openHid() {
    // MI_01 is the control interface; NexLinq matches on the same substring.
    const candidates = HID.devices(P.VID, P.PID).filter((d) =>
      (d.path || '').toLowerCase().includes('mi_01')
    );
    if (candidates.length === 0) {
      throw new Error(
        'HID control interface (MI_01) not found. Is the cooler connected?'
      );
    }
    this.hidInfo = candidates[0];
    try {
      this.hid = new HID.HID(this.hidInfo.path);
    } catch (err) {
      throw new Error(
        `Could not open the HID interface: ${err.message}\n` +
          'This usually means Phanteks NexLinq is still running and holding the device.'
      );
    }
  }

  _openUsb() {
    this.usbDevice = usb.findByIds(P.VID, P.PID);
    if (!this.usbDevice) {
      throw new Error('USB device not found.');
    }
    try {
      this.usbDevice.open();
    } catch (err) {
      // LIBUSB_ERROR_ACCESS here means another process already owns MI_00.
      // The HID interface allows shared access, so this is the first failure
      // point when NexLinq is still running.
      this.usbDevice = null;
      throw new Error(
        `Could not open the bulk interface (${err.message}).\n` +
          'Phanteks NexLinq is almost certainly still running and holding it.\n' +
          'Quit NexLinq from the system tray, then run this again.'
      );
    }

    this.usbInterface = this.usbDevice.interface(0); // MI_00
    if (this.usbInterface.isKernelDriverActive && this.usbInterface.isKernelDriverActive()) {
      this.usbInterface.detachKernelDriver();
    }
    try {
      this.usbInterface.claim();
    } catch (err) {
      throw new Error(
        `Could not claim the bulk interface: ${err.message}\n` +
          'This usually means Phanteks NexLinq is still running and holding the device.'
      );
    }

    this.epIn = this.usbInterface.endpoint(P.EP_IN);
    this.epOut = this.usbInterface.endpoint(P.EP_OUT);
    if (!this.epIn || !this.epOut) {
      throw new Error(
        `Expected endpoints 0x${P.EP_IN.toString(16)}/0x${P.EP_OUT.toString(16)} were not present.`
      );
    }
    this.epIn.timeout = ACK_TIMEOUT_MS;
    this.epOut.timeout = ACK_TIMEOUT_MS;
  }

  /** Send one HID command report. Firmware commands are rejected in buildHidReport. */
  sendCommand(fields) {
    if (!this.hid) throw new Error('Device is not open.');
    const report = P.buildHidReport(this.hidReportLength, fields);
    this.hid.write(Array.from(report));
    return report;
  }

  /** Await one HID input report. Resolves null on timeout. */
  readReply(timeoutMs = 2000) {
    if (!this.hid) throw new Error('Device is not open.');
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.hid.removeListener('data', onData);
        this.hid.removeListener('error', onError);
        resolve(value);
      };
      const onData = (data) => finish(data);
      const onError = () => finish(null);
      const timer = setTimeout(() => finish(null), timeoutMs);
      this.hid.on('data', onData);
      this.hid.on('error', onError);
    });
  }

  /** Write one 512-byte bulk packet. */
  _bulkWrite(packet) {
    return new Promise((resolve, reject) => {
      this.epOut.transfer(packet, (err) => (err ? reject(err) : resolve()));
    });
  }

  /** Read one 512-byte bulk reply. */
  _bulkRead() {
    return new Promise((resolve, reject) => {
      this.epIn.transfer(P.BULK_PACKET_SIZE, (err, data) =>
        err ? reject(err) : resolve(data)
      );
    });
  }

  /**
   * Push a media buffer (JPEG/PNG) over the bulk channel.
   *
   * The device drives the pace: write a page, wait for its ACK, write the next.
   * The ACK also feeds the device-side watchdog, so this loop must not stall.
   *
   * @param {Buffer} media    encoded image bytes
   * @param {(sent:number,total:number)=>void} [onProgress]
   */
  async sendMedia(media, onProgress) {
    if (!this.isOpen) throw new Error('Device is not open.');
    const total = P.pageCount(media);

    for (let page = 0; page < total; page++) {
      await this._bulkWrite(P.buildBulkPacket(media, page));

      const reply = await this._bulkRead();
      if (!reply || reply.length !== P.BULK_PACKET_SIZE) {
        throw new Error(`Page ${page}: expected a ${P.BULK_PACKET_SIZE}B ACK, got ${reply && reply.length}.`);
      }

      const acked = P.parseAckPage(reply);
      if (acked !== page) {
        throw new Error(`Page ${page}: device acknowledged page ${acked} instead.`);
      }
      if (onProgress) onProgress(page + 1, total);
    }
    return total;
  }

  _closeHid() {
    if (this.hid) {
      try {
        this.hid.close();
      } catch { /* already gone */ }
      this.hid = null;
    }
  }

  close() {
    this._closeHid();
    if (this.usbInterface) {
      try {
        this.usbInterface.release(true, () => {});
      } catch { /* already released */ }
      this.usbInterface = null;
    }
    if (this.usbDevice) {
      try {
        this.usbDevice.close();
      } catch { /* already closed */ }
      this.usbDevice = null;
    }
    this.epIn = null;
    this.epOut = null;
  }
}

module.exports = { LcdDevice, DEFAULT_HID_REPORT_LENGTH, ACK_TIMEOUT_MS };
