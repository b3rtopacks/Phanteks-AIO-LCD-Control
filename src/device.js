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
    /** Callers awaiting an input report; see _deliver. */
    this._waiters = [];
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
      // Attached ONCE. Every reply is routed through _deliver.
      this.hid.on('data', (data) => this._deliver(data));
      this.hid.on('error', () => this._failWaiters());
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
          'Another program is holding the panel - only one can drive it at a time.\n' +
          'Usually that is Phanteks NexLinq, or another copy of this app still\n' +
          'running (check the system tray, and Task Manager for "AIO LCD").'
      );
    }

    this.usbInterface = this.usbDevice.interface(0); // MI_00

    // Kernel-driver detach is a libusb concept that only applies on Linux/macOS.
    // On Windows the call itself throws LIBUSB_ERROR_NOT_SUPPORTED, so probing
    // for the method is not enough - it has to be attempted defensively.
    try {
      if (this.usbInterface.isKernelDriverActive()) {
        this.usbInterface.detachKernelDriver();
      }
    } catch {
      // Not supported on this platform; WinUSB is already bound to MI_00.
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

  /**
   * Send one HID command report. Firmware commands are rejected in buildHidReport.
   *
   * The Buffer is passed straight to node-hid. Converting it to a plain array
   * first (Array.from) allocated a 1025-element array of boxed numbers for
   * every page, roughly 130 per frame, which was a large share of the memory
   * churn that built up while the app was left running.
   */
  sendCommand(fields) {
    if (!this.hid) throw new Error('Device is not open.');
    const report = P.buildHidReport(this.hidReportLength, fields);
    this.hid.write(report);
    return report;
  }

  /**
   * Await one HID input report. Resolves null on timeout.
   *
   * Every command the device accepts is acknowledged, and those acks share the
   * one input endpoint. Pass `expectedCmd` to ignore unrelated acks still in
   * flight (for example a config ack arriving as an image transfer begins)
   * rather than mistaking the first report to arrive for the one awaited.
   *
   * @param {number} timeoutMs
   * @param {number} [expectedCmd] command byte to match at offset 1
   */
  readReply(timeoutMs = 2000, expectedCmd = null) {
    if (!this.hid) throw new Error('Device is not open.');

    return new Promise((resolve) => {
      const waiter = { expectedCmd, resolve, timer: null };
      waiter.timer = setTimeout(() => {
        this._waiters = this._waiters.filter((w) => w !== waiter);
        resolve(null);
      }, timeoutMs);
      this._waiters.push(waiter);
    });
  }

  /**
   * Deliver one input report to whichever caller is waiting for it.
   *
   * A single persistent listener feeds this. The previous version attached and
   * removed a listener per reply, and since a frame is ~130 acknowledged pages
   * that meant on the order of a thousand attach/detach cycles per second -
   * each one starting and stopping node-hid's native read loop. Cheap per call,
   * ruinous over hours.
   */
  _deliver(data) {
    if (!this._waiters.length) return;

    // Prefer the first waiter expecting this command; fall back to one that
    // accepts anything, so an unmatched reply cannot stall the queue.
    let index = this._waiters.findIndex(
      (w) => w.expectedCmd !== null && data && data[1] === w.expectedCmd
    );
    if (index === -1) {
      index = this._waiters.findIndex((w) => w.expectedCmd === null);
    }
    if (index === -1) return; // nobody wants it; let it drop

    const [waiter] = this._waiters.splice(index, 1);
    clearTimeout(waiter.timer);
    waiter.resolve(data);
  }

  /** Fail every pending reply, e.g. when the device errors or closes. */
  _failWaiters() {
    const waiters = this._waiters;
    this._waiters = [];
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve(null);
    }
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

  /**
   * Apply display config (power, brightness, rotation, background mode).
   * Waits for the device's ack so it cannot be mistaken for a later reply.
   */
  async setConfig(config) {
    if (!this.hid) throw new Error('Device is not open.');
    const report = P.buildConfigPacket(this.hidReportLength, config);
    const replyPromise = this.readReply(ACK_TIMEOUT_MS, P.Cmd.LcdDetail);
    this.hid.write(report);
    return replyPromise;
  }

  /**
   * Select a display layout (LcdInfo, cmd 48).
   *
   * The panel composites against a layout; without one selected it keeps showing
   * whatever it was last told to show, even after a successful image transfer.
   * Layout 0 means "background only, no widgets".
   *
   * Not acknowledged by the device, so this waits a beat instead - NexLinq uses
   * the same 200ms settle before pushing media.
   */
  async setLayout(layoutIndex = 0, settleMs = 200) {
    if (!this.hid) throw new Error("Device is not open.");
    const report = P.buildLayoutPacket(this.hidReportLength, layoutIndex);
    this.hid.write(report);
    await new Promise((r) => setTimeout(r, settleMs));
    return report;
  }

  /**
   * Push a still image over the HID channel.
   *
   * Slot 255 is the background layer and must be JPEG; other slots take PNG.
   * The device paces the transfer: each page is acknowledged with an echo of
   * command 40 carrying the page number, and only then may the next page go out.
   *
   * @param {Buffer} image  encoded image bytes
   * @param {number} [slot] image slot (255 = background)
   * @param {(sent:number,total:number)=>void} [onProgress]
   */
  async sendImage(image, slot = P.BG_SLOT, onProgress) {
    if (!this.hid) throw new Error('Device is not open.');
    const total = P.imagePageCount(image);

    for (let page = 0; page < total; page++) {
      const packet = P.buildImagePacket(this.hidReportLength, { image, page, slot });

      // Listen before writing - the ACK can arrive before write() returns.
      const replyPromise = this.readReply(ACK_TIMEOUT_MS, P.Cmd.LcdImage);
      this.hid.write(packet);
      const reply = await replyPromise;

      if (!reply) {
        throw new Error(`Page ${page}/${total}: no acknowledgement within ${ACK_TIMEOUT_MS}ms.`);
      }
      if (reply[1] !== P.Cmd.LcdImage) {
        throw new Error(`Page ${page}: expected a command-40 ack, got command ${reply[1]}.`);
      }
      const acked = P.parseHidAckPage(reply);
      if (acked !== page) {
        throw new Error(`Page ${page}: device acknowledged page ${acked} instead.`);
      }
      if (onProgress) onProgress(page + 1, total);
    }
    return total;
  }

  /**
   * Describe the screen as a single full-screen MEDIA widget.
   *
   * Video is not a background image - it is widget type 3 in a layout, so the
   * panel has to be told to expect one before the upload.
   */
  async setMediaWidget(options = {}, settleMs = 200) {
    if (!this.hid) throw new Error('Device is not open.');
    const report = P.buildMediaWidgetPacket(this.hidReportLength, options);
    this.hid.write(report);
    await new Promise((r) => setTimeout(r, settleMs));
    return report;
  }

  /**
   * Upload a whole H.264 MP4 over the bulk pipe.
   *
   * Unlike the image path this happens ONCE: the panel decodes and plays the
   * clip itself, so there is no per-frame USB cost and nothing to commit.
   * Chunks are 204788 bytes inside a 204800-byte packet, each acknowledged on
   * the bulk IN endpoint before the next goes out.
   */
  async sendVideo(video, onProgress) {
    if (!this.isOpen) throw new Error('Device is not open.');
    if (video.length > P.VIDEO_MAX_BYTES) {
      throw new Error(
        `Video is ${(video.length / 1048576).toFixed(1)}MB; the panel accepts at most ` +
          `${(P.VIDEO_MAX_BYTES / 1048576).toFixed(0)}MB.`
      );
    }

    const total = P.videoPageCount(video);
    for (let page = 0; page < total; page++) {
      await this._bulkWrite(P.buildVideoPacket(video, page));

      const reply = await this._bulkRead();
      if (!reply || reply.length === 0) {
        throw new Error(`Video page ${page}/${total}: no acknowledgement.`);
      }
      const acked = P.parseAckPage(reply);
      if (acked !== page) {
        throw new Error(`Video page ${page}: device acknowledged page ${acked} instead.`);
      }
      if (onProgress) onProgress(page + 1, total);
    }
    return total;
  }

  _closeHid() {
    this._failWaiters();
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
