'use strict';
/**
 * Phanteks LCD6-HD wire protocol.
 *
 * Derived from LibPhanteks.dll (Phanteks NexLinq 1.5.0.0), decompiled with ilspycmd.
 * Reference: LibPhanteks/Lcd6hdMaster.cs, Crc16Modbus.cs, Lcd6hdCmdType.cs
 *
 * The device is driven over TWO interfaces simultaneously:
 *   MI_01 (HID)    - commands, config, handshake, widget/layout setup
 *   MI_00 (WinUSB) - bulk media payloads (JPEG images, video)
 */

const VID = 0x1f3a;
const PID = 0x6502;

/** Bulk endpoints on MI_00. */
const EP_IN = 0x83;
const EP_OUT = 0x04;

/** Bulk packet size is fixed at 512 bytes. */
const BULK_PACKET_SIZE = 512;

/** Page number occupies bytes 9..11 (24-bit BE); payload starts at byte 12. */
const BULK_HEADER_LEN = 12;
const BULK_PAYLOAD_LEN = BULK_PACKET_SIZE - BULK_HEADER_LEN; // 500

/** The device echoes the acknowledged page at bytes 6..8 (24-bit BE). */
const ACK_PAGE_OFFSET = 6;

/** HID report framing: byte 0 is the report ID, byte 1 the command. */
const HID_REPORT_ID = 0x01;
const HID_HEADER_LEN = 11;

/** Screen geometry. `edition` is reported by the device (1480 on this unit). */
const SCREEN_WIDTH = 720;
const DEFAULT_SCREEN_HEIGHT = 1480;

/** Lcd6hdCmdType, verbatim from the decompiled enum. */
const Cmd = {
  None: 0,
  DeviceIn: 1,
  DeviceOut: 2,
  UpgradeSuccess: 3,
  Handshake: 33,
  ProductInfo: 34,
  LcdUpgradeStart: 35, // firmware write - never send
  LcdUpgrade: 36, // firmware write - never send
  SnGet: 37,
  SnSet: 38,
  LcdText: 39,
  LcdImage: 40,
  LcdVideo: 41,
  LcdDetail: 42,
  LcdReset: 47,
  LcdInfo: 48,
  LcdFctImage: 49,
  LcdFct: 50,
  LcdVideo_USB: 81,
  LcdFctVideo_USB: 84,
};

/**
 * Commands that write firmware. Sending either can brick the screen, and neither
 * is needed to display anything, so the transport refuses them outright.
 */
const FORBIDDEN_COMMANDS = new Set([Cmd.LcdUpgradeStart, Cmd.LcdUpgrade]);

/**
 * CRC16/Modbus - init 0xFFFF, reflected poly 0xA001.
 * Port of LibPhanteks.Crc16Modbus.Compute.
 */
function crc16Modbus(data) {
  let crc = 0xffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
    }
  }
  return crc & 0xffff;
}

/** Append the CRC little-endian, matching ComputeToLittleEndian. */
function withCrc(data) {
  const crc = crc16Modbus(data);
  return Buffer.concat([data, Buffer.from([crc & 0xff, (crc >> 8) & 0xff])]);
}

/** Verify a packet whose final two bytes are its CRC. */
function verifyCrc(packetWithCrc) {
  if (packetWithCrc.length < 2) return false;
  const body = packetWithCrc.subarray(0, packetWithCrc.length - 2);
  const expected = packetWithCrc.readUInt16LE(packetWithCrc.length - 2);
  return crc16Modbus(body) === expected;
}

/** Write a 24-bit big-endian integer at `offset`. */
function writeUInt24BE(buf, value, offset) {
  buf[offset] = (value >> 16) & 0xff;
  buf[offset + 1] = (value >> 8) & 0xff;
  buf[offset + 2] = value & 0xff;
}

/** Read a 24-bit big-endian integer at `offset`. */
function readUInt24BE(buf, offset) {
  return (buf[offset] << 16) | (buf[offset + 1] << 8) | buf[offset + 2];
}

/**
 * Build one HID command report.
 *
 * Layout (from SetLcdInfo and friends):
 *   [0]     report ID (0x01)
 *   [1]     command
 *   [2]     0x00
 *   [3]     total item count
 *   [4]     item index
 *   [5]     layout index
 *   [6..8]  sequence number, 24-bit BE
 *   [11..]  payload
 */
function buildHidReport(reportLength, { cmd, total = 0, index = 0, layoutIndex = 0, seq = 0, payload }) {
  if (FORBIDDEN_COMMANDS.has(cmd)) {
    throw new Error(`Refusing to send firmware command ${cmd} - this project never writes firmware.`);
  }
  const buf = Buffer.alloc(reportLength);
  buf[0] = HID_REPORT_ID;
  buf[1] = cmd;
  buf[2] = 0x00;
  buf[3] = total;
  buf[4] = index;
  buf[5] = layoutIndex;
  writeUInt24BE(buf, seq, 6);
  if (payload && payload.length) {
    const max = reportLength - HID_HEADER_LEN;
    if (payload.length > max) {
      throw new Error(`Payload ${payload.length}B exceeds ${max}B of HID report space.`);
    }
    payload.copy(buf, HID_HEADER_LEN);
  }
  return buf;
}

/**
 * Build one 512-byte bulk media packet carrying `page` of `media`.
 * Payload is sliced at BULK_PAYLOAD_LEN and zero-padded to a full packet.
 */
function buildBulkPacket(media, page) {
  const buf = Buffer.alloc(BULK_PACKET_SIZE);
  writeUInt24BE(buf, page, 9);
  media.copy(buf, BULK_HEADER_LEN, page * BULK_PAYLOAD_LEN, (page + 1) * BULK_PAYLOAD_LEN);
  return buf;
}

/** Total pages needed to transfer `media`. */
const pageCount = (media) => Math.ceil(media.length / BULK_PAYLOAD_LEN);

/** Extract the acknowledged page number from a 512-byte device reply. */
const parseAckPage = (reply) => readUInt24BE(reply, ACK_PAGE_OFFSET);

module.exports = {
  VID,
  PID,
  EP_IN,
  EP_OUT,
  BULK_PACKET_SIZE,
  BULK_HEADER_LEN,
  BULK_PAYLOAD_LEN,
  HID_REPORT_ID,
  HID_HEADER_LEN,
  SCREEN_WIDTH,
  DEFAULT_SCREEN_HEIGHT,
  Cmd,
  FORBIDDEN_COMMANDS,
  crc16Modbus,
  withCrc,
  verifyCrc,
  writeUInt24BE,
  readUInt24BE,
  buildHidReport,
  buildBulkPacket,
  pageCount,
  parseAckPage,
};
