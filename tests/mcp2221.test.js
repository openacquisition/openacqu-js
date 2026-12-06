import assert from "node:assert/strict";
import test from "node:test";

import { Mcp2221 } from "../assets/js/mcp2221.js";
import { I2cNak, ST_WRADDRL_NACK } from "../assets/js/protocol.js";

function status({ state = 0, byte18 = 0x10, byte21 = 0x60, scl = 1, sda = 1 } = {}) {
  const report = new Uint8Array(64);
  report[0] = 0x10;
  report[8] = state;
  report[18] = byte18;
  report[21] = byte21;
  report[22] = scl;
  report[23] = sda;
  return report;
}

function commandResponse(command, state, { ok = true } = {}) {
  const report = new Uint8Array(64);
  report[0] = command;
  report[1] = ok ? 0 : 1;
  report[2] = state;
  return report;
}

function dataResponse(bytes) {
  const report = new Uint8Array(64);
  report[0] = 0x40;
  report[1] = 0;
  report[2] = 0x55;
  report[3] = bytes.length;
  report.set(bytes, 4);
  return report;
}

class Scripted {
  constructor(reports) {
    this.reports = reports;
    this.sent = [];
  }

  async transact(bytes) {
    this.sent.push([...bytes]);
    const report = this.reports[this.sent.length - 1];
    if (!report) throw new Error(`no scripted response for command 0x${bytes[0].toString(16)}`);
    return report;
  }
}

test("a register read is a no-stop write followed by a repeated-start read", async () => {
  const transport = new Scripted([
    status(),
    commandResponse(0x94, 0),
    commandResponse(0x93, 0),
    dataResponse([0x01, 0x00]),
  ]);
  const engine = new Mcp2221(transport);
  const bytes = await engine.readRegister(0x60, 0x00, 2);
  assert.deepEqual([...bytes], [0x01, 0x00]);
  assert.deepEqual(
    transport.sent.map((payload) => payload[0]),
    [0x10, 0x94, 0x93, 0x40],
  );
  const write = transport.sent[1];
  assert.equal(write[1], 1);
  assert.equal(write[3], 0x60 << 1);
  assert.equal(write[4], 0x00);
  const read = transport.sent[2];
  assert.equal(read[1], 2);
  assert.equal(read[3], (0x60 << 1) | 1);
});

test("a second register read skips the status poll when the bus stayed clean", async () => {
  const transport = new Scripted([
    status(),
    commandResponse(0x94, 0),
    commandResponse(0x93, 0),
    dataResponse([0x01, 0x00]),
    commandResponse(0x94, 0),
    commandResponse(0x93, 0),
    dataResponse([0x02, 0x00]),
  ]);
  const engine = new Mcp2221(transport);
  await engine.readRegister(0x60, 0x00, 2);
  const bytes = await engine.readRegister(0x60, 0x00, 2);
  assert.deepEqual([...bytes], [0x02, 0x00]);
  assert.deepEqual(
    transport.sent.map((payload) => payload[0]),
    [0x10, 0x94, 0x93, 0x40, 0x94, 0x93, 0x40],
  );
});

test("a missing acknowledge cancels an initialized bus and surfaces the NAK", async () => {
  const transport = new Scripted([
    status(),
    commandResponse(0x94, ST_WRADDRL_NACK, { ok: false }),
    status({ byte21: 0 }),
  ]);
  const engine = new Mcp2221(transport);
  assert.equal(engine.recoveries, 0);
  await assert.rejects(engine.readRegister(0x60, 0x20, 2), I2cNak);
  assert.ok(engine.recoveries >= 1);
});
