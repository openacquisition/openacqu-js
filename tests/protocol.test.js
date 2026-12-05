import assert from "node:assert/strict";
import test from "node:test";

import {
  CalibrationCorrupt,
  applyHotJunctionC,
  boilingPointC,
  crc16CcittFalse,
  decodeResolution,
  decodeSensorConfig,
  decodeTemperature,
  packCalibration,
  speedDivider,
  unpackCalibration,
  updateBoil,
  updateIce,
} from "../assets/js/protocol.js";

const COMPLETE = Uint8Array.from(
  "4f43414c0107240053070000a0860100cd8b010000000000a086010089f8ffffe48c0f000100000002000000d0be0000".match(
    /../g,
  ),
  (byte) => Number.parseInt(byte, 16),
);

test("crc16 matches the CCITT-FALSE check value", () => {
  assert.equal(crc16CcittFalse(new TextEncoder().encode("123456789")), 0x29b1);
});

test("a complete calibration record corrects the two stored points", () => {
  const record = unpackCalibration(COMPLETE);
  assert.equal(record.offsetMdeg, -1911);
  assert.equal(record.slopePpm, 1019108);
  assert.equal(record.coefficientsValid, true);
  assert.ok(Math.abs(applyHotJunctionC(record, 1.875) - 0) < 0.001);
  assert.ok(Math.abs(applyHotJunctionC(record, 100) - 100) < 0.001);
  assert.equal(applyHotJunctionC(null, 1.875), 1.875);
});

test("a calibration record packs back to the same bytes", () => {
  const record = unpackCalibration(COMPLETE);
  assert.equal(record.iceReadingMdeg, 1875);
  assert.equal(record.boilReadingMdeg, 100_000);
  assert.equal(record.pressurePa, 101_325);
  assert.equal(record.iceTrueMdeg, 0);
  assert.equal(record.boilTrueMdeg, 100_000);
  assert.equal(record.iceAt, 1);
  assert.equal(record.boilAt, 2);
  assert.deepEqual(packCalibration(record), COMPLETE);
});

test("ice and boil points reject a reading that is far from the bath", () => {
  assert.ok(Math.abs(boilingPointC(101.325) - 100) < 1e-9);
  assert.throws(() => updateIce(null, { readingC: 25, at: 1 }), /more than 5 °C/);
  assert.throws(() => updateBoil(null, { readingC: 25, pressureKpa: 101.325, at: 1 }), /more than 5 °C/);
  const ice = updateIce(null, { readingC: 0.2, at: 10 });
  assert.equal(ice.icePresent, true);
  assert.equal(ice.coefficientsValid, false);
  const both = updateBoil(ice, { readingC: 100, pressureKpa: 101.325, at: 20 });
  assert.equal(both.coefficientsValid, true);
  assert.equal(both.pressurePa, 101_325);
  assert.ok(Math.abs(applyHotJunctionC(both, 0.2) - 0) < 0.002);
  assert.ok(Math.abs(applyHotJunctionC(both, 100) - 100) < 0.002);
  assert.deepEqual(unpackCalibration(packCalibration(both)), both);
});

test("blank and damaged calibration records", () => {
  assert.equal(unpackCalibration(new Uint8Array(48)), null);
  assert.equal(unpackCalibration(new Uint8Array(48).fill(0xff)), null);
  const damaged = new Uint8Array(COMPLETE);
  damaged[8] ^= 0xff;
  assert.throws(() => unpackCalibration(damaged), CalibrationCorrupt);
});

test("MCP9600 register decoding", () => {
  assert.equal(decodeTemperature(0x01, 0x00), 16);
  assert.equal(decodeTemperature(0x00, 0x1e), 1.875);
  assert.equal(decodeTemperature(0xff, 0xf0), -1);
  assert.deepEqual(decodeSensorConfig(0x33), { type: "N", filter: 3 });
  assert.equal(decodeResolution(0x00), 18);
  assert.equal(decodeResolution(0x20), 16);
  assert.equal(decodeResolution(0x40), 14);
  assert.equal(decodeResolution(0x60), 12);
});

test("100 kHz uses the MCP2221A divider", () => {
  assert.equal(speedDivider(100_000), 118);
});
