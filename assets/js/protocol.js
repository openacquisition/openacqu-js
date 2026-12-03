/**
 * Pure TMP1 and MCP2221A helpers. No browser APIs, so the same bytes the
 * Python library uses can be checked here without a probe attached.
 */

export const USB_VID = 0x04d8;
export const USB_PID = 0x00dd;

export const MCP9600_ADDRESS = 0x60;
export const EEPROM_ADDRESS = 0x50;
export const GPIO_ADDRESS = 0x43;
export const EXPECTED_DEVICE_ID = 0x40;
export const PRODUCT_TEMPERATURE = 0x01;

export const CMD_STATUS = 0x10;
export const CMD_I2C_GET = 0x40;
export const CMD_I2C_WRITE = 0x90;
export const CMD_I2C_READ = 0x91;
export const CMD_I2C_READ_RESTART = 0x93;
export const CMD_I2C_WRITE_NO_STOP = 0x94;
export const I2C_CANCEL = 0x10;
export const I2C_SET_SPEED = 0x20;

export const ST_IDLE = 0x00;
export const ST_WRADDRL_NACK = 0x25;
export const ST_WRITEDATA_END_NOSTOP = 0x45;
export const ST_READDATA_WAIT = 0x54;
export const ST_READDATA_WAITGET = 0x55;

const WRITE_BUSY = new Set([
  0x20, 0x21, 0x22, 0x24, 0x40, 0x41, 0x42,
]);
const WRITE_POLL_BUSY = new Set([
  0x20, 0x21, 0x22, 0x24, 0x40, 0x41, 0x42, 0x60, 0x61,
]);
const READ_BUSY = new Set([
  0x20, 0x21, 0x22, 0x24, 0x50, 0x51, 0x53, 0x61,
]);

const THERMOCOUPLE_TYPES = ["K", "J", "T", "N", "S", "E", "B", "R"];
const RESOLUTION_BITS = [18, 16, 14, 12];

const RECORD_SIZE = 48;
const FLAG_ICE = 0x01;
const FLAG_BOIL = 0x02;
const FLAG_COEFFICIENTS = 0x04;

export class CalibrationCorrupt extends Error {
  constructor() {
    super("Calibration record is damaged");
    this.name = "CalibrationCorrupt";
  }
}

export class I2cNak extends Error {
  constructor() {
    super("Device did not acknowledge");
    this.name = "I2cNak";
  }
}

export function crc16CcittFalse(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if (crc & 0x8000) crc = ((crc << 1) ^ 0x1021) & 0xffff;
      else crc = (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function readI32LE(bytes, offset) {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  );
}

function readU32LE(bytes, offset) {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

export function divRound(numer, denom) {
  let n = numer;
  let d = denom;
  if (d < 0) {
    n = -n;
    d = -d;
  }
  if (n >= 0) return Math.floor((n + Math.floor(d / 2)) / d);
  return -Math.floor((-n + Math.floor(d / 2)) / d);
}

/** Blank EEPROM returns null. A damaged OCAL record throws. */
export function unpackCalibration(bytes) {
  if (bytes.length !== RECORD_SIZE) throw new CalibrationCorrupt();
  const magic = bytes[0] === 0x4f && bytes[1] === 0x43 && bytes[2] === 0x41 && bytes[3] === 0x4c;
  if (!magic) return null;
  const prefix = bytes.subarray(0, 44);
  const crc = bytes[44] | (bytes[45] << 8);
  if (crc16CcittFalse(prefix) !== crc || bytes[46] !== 0 || bytes[47] !== 0) {
    throw new CalibrationCorrupt();
  }
  const version = bytes[4];
  const flags = bytes[5];
  const body = bytes[6] | (bytes[7] << 8);
  if (version !== 1 || body !== 36 || flags & ~0x07) throw new CalibrationCorrupt();
  const record = {
    flags,
    offsetMdeg: readI32LE(bytes, 28),
    slopePpm: readI32LE(bytes, 32),
    icePresent: (flags & FLAG_ICE) !== 0,
    boilPresent: (flags & FLAG_BOIL) !== 0,
    coefficientsValid: (flags & FLAG_COEFFICIENTS) !== 0,
  };
  if (record.coefficientsValid && !(record.icePresent && record.boilPresent)) {
    throw new CalibrationCorrupt();
  }
  return record;
}

/** Same correction as openacqu-python apply_hot_junction_c. */
export function applyHotJunctionC(record, readingC) {
  if (!record || !record.coefficientsValid) return readingC;
  const readingMdeg = Math.round(readingC * 1000);
  const corrected = record.offsetMdeg + divRound(record.slopePpm * readingMdeg, 1_000_000);
  return corrected / 1000;
}

/** MCP9600 16-bit temperature, 0.0625 °C per count, big-endian. */
export function decodeTemperature(msb, lsb) {
  let raw = ((msb << 8) | lsb) & 0xffff;
  if (raw & 0x8000) raw -= 0x10000;
  return raw / 16;
}

export function decodeSensorConfig(byte) {
  return {
    type: THERMOCOUPLE_TYPES[(byte >> 4) & 0x07],
    filter: byte & 0x07,
  };
}

export function decodeResolution(byte) {
  return RESOLUTION_BITS[(byte >> 5) & 0x03];
}

export function formatEui(bytes) {
  return [...bytes].map((byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join("-");
}

export function parseStatus(report) {
  return {
    echo: report[0],
    status: report[1],
    speedSet: report[3],
    state: report[8],
    confused: report[18] === 0x08 && report[8] !== ST_WRITEDATA_END_NOSTOP,
    initialized: report[21] !== 0,
    scl: report[22],
    sda: report[23],
  };
}

export function isWriteBusy(state) {
  return WRITE_BUSY.has(state);
}

export function isWritePollBusy(state) {
  return WRITE_POLL_BUSY.has(state);
}

export function isReadBusy(state) {
  return READ_BUSY.has(state);
}

export function speedDivider(hz) {
  const divider = Math.round(12_000_000 / hz) - 2;
  if (divider < 0 || divider > 255) {
    throw new Error("I2C speed is outside the MCP2221A range");
  }
  return divider;
}
