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
    iceReadingMdeg: readI32LE(bytes, 8),
    boilReadingMdeg: readI32LE(bytes, 12),
    pressurePa: readU32LE(bytes, 16),
    iceTrueMdeg: readI32LE(bytes, 20),
    boilTrueMdeg: readI32LE(bytes, 24),
    offsetMdeg: readI32LE(bytes, 28),
    slopePpm: readI32LE(bytes, 32),
    iceAt: readU32LE(bytes, 36),
    boilAt: readU32LE(bytes, 40),
    icePresent: (flags & FLAG_ICE) !== 0,
    boilPresent: (flags & FLAG_BOIL) !== 0,
    coefficientsValid: (flags & FLAG_COEFFICIENTS) !== 0,
  };
  if (record.coefficientsValid && !(record.icePresent && record.boilPresent)) {
    throw new CalibrationCorrupt();
  }
  return record;
}

const READING_TOLERANCE_MDEG = 5_000;
const ICE_TRUE_MIN_MDEG = -5_000;
const ICE_TRUE_MAX_MDEG = 5_000;
const PRESSURE_MIN_KPA = 30;
const PRESSURE_MAX_KPA = 110;
const MIN_SPAN_MDEG = 10_000;
const PPM = 1_000_000;

function writeI32LE(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >> 8) & 0xff;
  bytes[offset + 2] = (value >> 16) & 0xff;
  bytes[offset + 3] = (value >> 24) & 0xff;
}

function writeU32LE(bytes, offset, value) {
  const v = value >>> 0;
  bytes[offset] = v & 0xff;
  bytes[offset + 1] = (v >> 8) & 0xff;
  bytes[offset + 2] = (v >> 16) & 0xff;
  bytes[offset + 3] = (v >> 24) & 0xff;
}

function cToMdeg(value) {
  if (!Number.isFinite(value)) throw new Error("Temperature must be a finite number.");
  const scaled = Math.round(value * 1000);
  if (scaled < -2_147_483_648 || scaled > 2_147_483_647) {
    throw new Error("Temperature does not fit in the calibration record.");
  }
  return scaled;
}

function formatMdeg(mdeg) {
  return (mdeg / 1000).toFixed(3);
}

/** Absolute pressure in kPa to the boiling point of water, in °C. */
export function boilingPointC(pressureKpa) {
  if (!Number.isFinite(pressureKpa) || pressureKpa <= 0) {
    throw new Error("Pressure must be greater than 0 kPa.");
  }
  const pressurePa = Math.round(pressureKpa * 1000);
  const inv = 1 / 373.15 - Math.log(pressurePa / 101_325) * (8.314 / 40_660);
  if (inv <= 0) throw new Error("Pressure is outside the boiling-point formula.");
  return 1 / inv - 273.15;
}

/** Serialize a record to the 48-byte EEPROM layout. */
export function packCalibration(record) {
  const bytes = new Uint8Array(RECORD_SIZE);
  bytes.set([0x4f, 0x43, 0x41, 0x4c, 1, record.flags & 0xff, 36, 0]);
  writeI32LE(bytes, 8, record.iceReadingMdeg);
  writeI32LE(bytes, 12, record.boilReadingMdeg);
  writeU32LE(bytes, 16, record.pressurePa);
  writeI32LE(bytes, 20, record.iceTrueMdeg);
  writeI32LE(bytes, 24, record.boilTrueMdeg);
  writeI32LE(bytes, 28, record.offsetMdeg);
  writeI32LE(bytes, 32, record.slopePpm);
  writeU32LE(bytes, 36, record.iceAt);
  writeU32LE(bytes, 40, record.boilAt);
  const crc = crc16CcittFalse(bytes.subarray(0, 44));
  bytes[44] = crc & 0xff;
  bytes[45] = (crc >> 8) & 0xff;
  return bytes;
}

/**
 * Record an ice point. The true temperature is 0 °C unless `trueC` is set.
 * A boiling point already on the record is kept.
 */
export function updateIce(existing, { readingC, trueC = 0, at }) {
  const readingMdeg = cToMdeg(readingC);
  const trueMdeg = cToMdeg(trueC);
  if (trueMdeg < ICE_TRUE_MIN_MDEG || trueMdeg > ICE_TRUE_MAX_MDEG) {
    throw new Error("The ice bath must be between -5 °C and 5 °C. The point was not stored.");
  }
  if (Math.abs(readingMdeg - trueMdeg) > READING_TOLERANCE_MDEG) {
    throw new Error(
      `The ice reading is ${formatMdeg(readingMdeg)} °C, more than 5 °C from ${formatMdeg(trueMdeg)} °C. The point was not stored.`,
    );
  }
  return assembleCalibration({
    iceReadingMdeg: readingMdeg,
    iceTrueMdeg: trueMdeg,
    iceAt: unixSeconds(at),
    boilReadingMdeg: existing?.boilPresent ? existing.boilReadingMdeg : 0,
    boilTrueMdeg: existing?.boilPresent ? existing.boilTrueMdeg : 0,
    pressurePa: existing?.boilPresent ? existing.pressurePa : 0,
    boilAt: existing?.boilPresent ? existing.boilAt : 0,
    ice: true,
    boil: Boolean(existing?.boilPresent),
  });
}

/** Record a boiling point from absolute pressure in kPa. The ice point is kept. */
export function updateBoil(existing, { readingC, pressureKpa, trueC = null, at }) {
  if (!Number.isFinite(pressureKpa) || pressureKpa <= 0) {
    throw new Error("Enter the absolute pressure in kPa.");
  }
  const pressurePa = Math.round(pressureKpa * 1000);
  if (pressurePa > 0xffffffff) throw new Error("Pressure does not fit in the calibration record.");
  const storedKpa = pressurePa / 1000;
  if (storedKpa < PRESSURE_MIN_KPA || storedKpa > PRESSURE_MAX_KPA) {
    throw new Error("Pressure must be between 30 and 110 kPa. The point was not stored.");
  }
  const formulaMdeg = cToMdeg(boilingPointC(storedKpa));
  const trueMdeg = trueC == null ? formulaMdeg : cToMdeg(trueC);
  const readingMdeg = cToMdeg(readingC);
  if (Math.abs(readingMdeg - trueMdeg) > READING_TOLERANCE_MDEG) {
    throw new Error(
      `The boiling reading is ${formatMdeg(readingMdeg)} °C, more than 5 °C from ${formatMdeg(trueMdeg)} °C at ${storedKpa.toFixed(3)} kPa. The point was not stored.`,
    );
  }
  return assembleCalibration({
    iceReadingMdeg: existing?.icePresent ? existing.iceReadingMdeg : 0,
    iceTrueMdeg: existing?.icePresent ? existing.iceTrueMdeg : 0,
    iceAt: existing?.icePresent ? existing.iceAt : 0,
    boilReadingMdeg: readingMdeg,
    boilTrueMdeg: trueMdeg,
    pressurePa,
    boilAt: unixSeconds(at),
    ice: Boolean(existing?.icePresent),
    boil: true,
  });
}

function unixSeconds(at) {
  if (!Number.isInteger(at) || at < 0 || at > 0xffffffff) {
    throw new Error("Calibration time does not fit in the record.");
  }
  return at;
}

function assembleCalibration(point) {
  let flags = 0;
  let offsetMdeg = 0;
  let slopePpm = 0;
  if (point.ice) flags |= FLAG_ICE;
  if (point.boil) flags |= FLAG_BOIL;
  if (point.ice && point.boil) {
    const span = point.boilReadingMdeg - point.iceReadingMdeg;
    if (span === 0) throw new Error("The ice and boiling readings are equal. The point was not stored.");
    if (Math.abs(span) < MIN_SPAN_MDEG) {
      throw new Error(
        `The ice and boiling readings are ${formatMdeg(Math.abs(span))} °C apart, under the 10 °C minimum. The point was not stored.`,
      );
    }
    slopePpm = divRound((point.boilTrueMdeg - point.iceTrueMdeg) * PPM, span);
    offsetMdeg = point.iceTrueMdeg - divRound(slopePpm * point.iceReadingMdeg, PPM);
    flags |= FLAG_COEFFICIENTS;
  }
  return {
    flags,
    iceReadingMdeg: point.ice ? point.iceReadingMdeg : 0,
    boilReadingMdeg: point.boil ? point.boilReadingMdeg : 0,
    pressurePa: point.boil ? point.pressurePa : 0,
    iceTrueMdeg: point.ice ? point.iceTrueMdeg : 0,
    boilTrueMdeg: point.boil ? point.boilTrueMdeg : 0,
    offsetMdeg,
    slopePpm,
    iceAt: point.ice ? point.iceAt : 0,
    boilAt: point.boil ? point.boilAt : 0,
    icePresent: point.ice,
    boilPresent: point.boil,
    coefficientsValid: (flags & FLAG_COEFFICIENTS) !== 0,
  };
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
