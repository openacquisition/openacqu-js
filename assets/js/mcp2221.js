/**
 * MCP2221A I2C over WebHID.
 *
 * Reports are 64 bytes. The command byte is the first byte, and WebHID keeps
 * the report id separate, matching hidapi. Register reads are a no-stop write
 * of the register address followed by a repeated-start read, which is the
 * sequence openacqu-python uses through EasyMCP2221.
 */

import {
  CMD_I2C_GET,
  CMD_I2C_READ,
  CMD_I2C_READ_RESTART,
  CMD_I2C_WRITE,
  CMD_I2C_WRITE_NO_STOP,
  CMD_STATUS,
  I2C_CANCEL,
  I2C_SET_SPEED,
  I2cNak,
  ST_IDLE,
  ST_READDATA_WAIT,
  ST_READDATA_WAITGET,
  ST_WRADDRL_NACK,
  isReadBusy,
  isWriteBusy,
  parseStatus,
  speedDivider,
} from "./protocol.js";

const MAX_POLLS = 40;

export class Mcp2221 {
  constructor(transport, { timeoutMs = 1000 } = {}) {
    this.transport = transport;
    this.timeoutMs = timeoutMs;
    this.dirty = false;
    // After a clean status check, skip further status polls until something fails.
    this.busChecked = false;
    // Bumped when the bus is cancelled. The LP5817 can shut down if SCL stays low.
    this.recoveries = 0;
  }

  async transact(bytes) {
    const report = await this.transport.transact(bytes);
    if (!report || report.length < 24) throw new Error("Short HID response");
    return report;
  }

  async ping() {
    await this.transact([CMD_STATUS]);
  }

  async status() {
    return parseStatus(await this.transact([CMD_STATUS]));
  }

  async setSpeed(hz) {
    const divider = speedDivider(hz);
    const command = [CMD_STATUS, 0x00, 0x00, I2C_SET_SPEED, divider];
    let report = await this.transact(command);
    if (report[3] !== I2C_SET_SPEED && this.dirty) {
      await this.release();
      report = await this.transact(command);
    }
    if (report[3] !== I2C_SET_SPEED) {
      this.dirty = true;
      throw new Error("Could not set the I2C speed");
    }
  }

  async release() {
    this.busChecked = false;
    const current = await this.status();
    if (!current.initialized) {
      this.dirty = false;
      return;
    }
    // Cancelling can hold SCL low long enough for the LP5817 to enter shutdown.
    this.recoveries += 1;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.transact([CMD_STATUS, 0x00, I2C_CANCEL]);
      const after = await this.status();
      if (after.state === ST_IDLE && after.scl === 1 && after.sda === 1) {
        this.dirty = false;
        this.busChecked = true;
        return;
      }
    }
    const after = await this.status();
    this.dirty = true;
    if (after.scl === 0) throw new Error("I2C SCL is stuck low");
    if (after.sda === 0) throw new Error("I2C SDA is stuck low");
    throw new Error("Could not cancel the I2C transfer");
  }

  /**
   * Confirm the I2C engine is usable. After a clean check, later calls are
   * free until a failure marks the bus dirty again.
   */
  async ensureReady({ force = false } = {}) {
    if (this.dirty) {
      await this.release();
      return;
    }
    if (!force && this.busChecked) return;
    const current = await this.status();
    this.busChecked = true;
    if (current.confused) await this.release();
  }

  async write(address, data, { noStop = false, skipReady = false } = {}) {
    checkAddress(address);
    if (data.length < 1 || data.length > 60) {
      throw new Error("I2C write must be 1 to 60 bytes");
    }
    if (!skipReady) await this.ensureReady();
    const header = [
      noStop ? CMD_I2C_WRITE_NO_STOP : CMD_I2C_WRITE,
      data.length & 0xff,
      (data.length >> 8) & 0xff,
      (address << 1) & 0xff,
    ];
    const payload = [...header, ...data];
    // Rely on the write command reply. Extra status polls after an OK add a
    // HID round trip without helping short transfers (register pointer writes).
    await this.poll(async () => {
      const report = await this.transact(payload);
      if (report[1] === 0) return "done";
      if (isWriteBusy(report[2])) return "again";
      await this.failTransfer(report[2]);
      return "done";
    }, "I2C write timed out");
  }

  async read(address, length, { restart = false, skipReady = false } = {}) {
    checkAddress(address);
    if (length < 1 || length > 60) throw new Error("I2C read must be 1 to 60 bytes");
    if (!skipReady) await this.ensureReady();
    const report = await this.transact([
      restart ? CMD_I2C_READ_RESTART : CMD_I2C_READ,
      length & 0xff,
      (length >> 8) & 0xff,
      ((address << 1) & 0xff) | 1,
    ]);
    if (report[1] !== 0) await this.failTransfer(report[2]);
    const data = [];
    await this.poll(async () => {
      const chunk = await this.transact([CMD_I2C_GET]);
      const state = chunk[2];
      if (isReadBusy(state)) return "again";
      if (state === ST_READDATA_WAIT || state === ST_READDATA_WAITGET) {
        const count = chunk[3];
        for (let index = 0; index < count; index += 1) data.push(chunk[4 + index]);
        return state === ST_READDATA_WAITGET ? "done" : "again";
      }
      if (state === ST_WRADDRL_NACK || state === 0x23) await this.failTransfer(ST_WRADDRL_NACK);
      await this.failTransfer(state);
      return "done";
    }, "I2C read timed out");
    return Uint8Array.from(data);
  }

  async readRegister(address, register, length) {
    await this.ensureReady();
    await this.write(address, [register & 0xff], { noStop: true, skipReady: true });
    return this.read(address, length, { restart: true, skipReady: true });
  }

  async poll(step, timeoutMessage) {
    const deadline = Date.now() + this.timeoutMs;
    for (let attempt = 0; attempt < MAX_POLLS; attempt += 1) {
      const result = await step();
      if (result === "done") return;
      if (Date.now() > deadline) break;
    }
    await this.fail(timeoutMessage);
  }

  async failTransfer(state) {
    this.dirty = true;
    this.recoveries += 1;
    try {
      await this.release();
    } catch {
      /* The transfer error is the one to surface. */
    }
    if (state === ST_WRADDRL_NACK) throw new I2cNak();
    if (state === 0x44 || state === 0x62 || state === 0x23) {
      throw new Error("I2C engine timed out");
    }
    const code = (state ?? 0).toString(16).padStart(2, "0");
    throw new Error(`I2C transfer failed (state 0x${code})`);
  }

  async fail(message) {
    this.dirty = true;
    this.recoveries += 1;
    try {
      await this.release();
    } catch {
      /* Keep the original failure. */
    }
    throw new Error(message);
  }
}

function checkAddress(address) {
  if (!Number.isInteger(address) || address < 0 || address > 127) {
    throw new Error("I2C address is out of range");
  }
}

export class WebHidTransport {
  constructor(device) {
    this.device = device;
    this.reportId = 0;
    this._pending = null;
    this._chain = Promise.resolve();
    this._onReport = (event) => this._receive(event);
  }

  async open() {
    if (!this.device.opened) await this.device.open();
    this.reportId = outputReportId(this.device);
    this.device.addEventListener("inputreport", this._onReport);
  }

  async close() {
    this.device.removeEventListener("inputreport", this._onReport);
    if (this._pending) {
      clearTimeout(this._pending.timer);
      this._pending.reject(new Error("The probe was closed"));
      this._pending = null;
    }
    if (this.device.opened) await this.device.close();
  }

  transact(bytes) {
    const run = this._chain.then(() => this._once(bytes));
    this._chain = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  _once(bytes) {
    const body = new Uint8Array(64);
    body.set(bytes.slice(0, 64));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this._pending) return;
        this._pending = null;
        reject(new Error("The probe did not answer over USB"));
      }, 1000);
      this._pending = { resolve, reject, timer, echo: body[0] };
      this.device.sendReport(this.reportId, body).catch((error) => {
        clearTimeout(timer);
        this._pending = null;
        reject(error);
      });
    });
  }

  _receive(event) {
    if (!this._pending) return;
    if (event.reportId !== this.reportId) return;
    const view = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    let copy = new Uint8Array(view);
    if (copy.length === 65 && copy[0] === this.reportId) copy = copy.slice(1);
    if (copy[0] !== this._pending.echo) return;
    const pending = this._pending;
    this._pending = null;
    clearTimeout(pending.timer);
    pending.resolve(copy);
  }
}

function outputReportId(device) {
  for (const collection of device.collections ?? []) {
    const report = collection.outputReports?.[0];
    if (report && Number.isInteger(report.reportId)) return report.reportId;
  }
  return 0;
}
