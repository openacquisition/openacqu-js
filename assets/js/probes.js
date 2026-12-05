/**
 * TMP1 over an MCP2221A, plus a simulated probe for browsers without USB.
 */

import { Mcp2221, WebHidTransport } from "./mcp2221.js";
import {
  EEPROM_ADDRESS,
  EXPECTED_DEVICE_ID,
  GPIO_ADDRESS,
  MCP9600_ADDRESS,
  PRODUCT_TEMPERATURE,
  applyHotJunctionC,
  decodeResolution,
  decodeSensorConfig,
  decodeTemperature,
  formatEui,
  unpackCalibration,
} from "./protocol.js";

const SETTLE_MS = 50;
const READY_MS = 2000;

// LP5817 independent address. OUT0 is red, OUT1 green, OUT2 blue.
const LED_ADDRESS = 0x2d;
const LED_INIT = [
  [0x00, 0x01], // CHIP_EN
  [0x01, 0x00], // 25.5 mA full scale
  [0x02, 0x07], // enable OUT0, OUT1, OUT2
  [0x0f, 0x55], // latch DEV_CONFIG
  [0x14, 0xff],
  [0x15, 0xff],
  [0x16, 0xff], // full dot current
  [0x18, 0x00],
  [0x19, 0x00],
  [0x1a, 0x00], // PWM starts off
];

export function probeLabel(eui, prefix) {
  const text = formatEui(eui);
  const tail = text.slice(-5).replace("-", "");
  return `${prefix} ${tail}`;
}

export async function openTemp1(device) {
  const transport = new WebHidTransport(device);
  const engine = new Mcp2221(transport);
  try {
    await transport.open();
    // A HID status read resumes USB. USBCFG then powers the sensor rail.
    await engine.ping();
    await sleep(SETTLE_MS);
    try {
      await engine.setSpeed(100_000);
    } catch {
      /* The chip already starts at 100 kHz. */
    }
    await waitForSensor(engine);
    const identity = await engine.readRegister(MCP9600_ADDRESS, 0x20, 2);
    if (identity[0] !== EXPECTED_DEVICE_ID) {
      throw new Error(`Expected an MCP9600 (0x40) and found 0x${hex(identity[0])}`);
    }
    const product = (await engine.readRegister(GPIO_ADDRESS, 0x0f, 1))[0];
    if (product !== PRODUCT_TEMPERATURE) {
      throw new Error(`Expected a TMP1 (product 0x01) and found 0x${hex(product)}`);
    }
    const eui = await engine.readRegister(EEPROM_ADDRESS, 0xfa, 6);
    let calibration = null;
    let calibrationError = null;
    try {
      calibration = unpackCalibration(await engine.readRegister(EEPROM_ADDRESS, 0x00, 48));
    } catch (error) {
      if (error.name !== "CalibrationCorrupt") throw error;
      calibrationError = error.message;
    }
    const probe = new Temp1Probe({
      engine,
      device,
      eui,
      product,
      calibration,
      calibrationError,
      deviceId: identity[0],
      revision: `${(identity[1] >> 4) & 0x0f}.${identity[1] & 0x0f}`,
    });
    await probe.refreshSettings();
    return probe;
  } catch (error) {
    await transport.close().catch(() => {});
    throw error;
  }
}

class Temp1Probe {
  constructor(info) {
    this.kind = "usb";
    this.engine = info.engine;
    this.device = info.device;
    this.eui = info.eui;
    this.product = info.product;
    this.calibration = info.calibration;
    this.calibrationError = info.calibrationError;
    this.deviceId = info.deviceId;
    this.revision = info.revision;
    this.id = `usb-${formatEui(info.eui)}`;
    this.label = probeLabel(info.eui, "TMP1");
    this.euiText = formatEui(info.eui);
    this.settings = { type: "—", filter: "—", resolutionBits: "—" };
    this.ledReady = false;
    this.color = null;
    this._tail = Promise.resolve();
  }

  run(task) {
    const run = this._tail.then(task, task);
    this._tail = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  refreshSettings() {
    return this.run(() => this.readSettings());
  }

  readFast() {
    return this.run(() => this.readTemperature());
  }

  setLed(color) {
    this.color = color;
    return this.run(() => this.writeLed(color.pwm));
  }

  close() {
    return this.run(() => this.shutdown());
  }

  async readSettings() {
    const sensor = (await this.engine.readRegister(MCP9600_ADDRESS, 0x05, 1))[0];
    const device = (await this.engine.readRegister(MCP9600_ADDRESS, 0x06, 1))[0];
    const decoded = decodeSensorConfig(sensor);
    this.settings = {
      type: decoded.type,
      filter: decoded.filter,
      resolutionBits: decodeResolution(device),
    };
  }

  async readTemperature() {
    // Registers 0x00 through 0x04 are contiguous: hot, delta, cold, raw, status.
    const raw = await this.engine.readRegister(MCP9600_ADDRESS, 0x00, 10);
    if (raw.length < 10) throw new Error("Temperature reading was short");
    const hotRawC = decodeTemperature(raw[0], raw[1]);
    const coldC = decodeTemperature(raw[4], raw[5]);
    let hotC = hotRawC;
    let mode = "raw";
    if (this.calibrationError) mode = "damaged";
    else if (this.calibration?.coefficientsValid) {
      hotC = applyHotJunctionC(this.calibration, hotRawC);
      mode = "calibrated";
    }
    return {
      hotC,
      hotRawC,
      coldC,
      openCircuit: (raw[9] & 0x10) !== 0,
      mode,
      type: this.settings.type,
      filter: this.settings.filter,
      resolutionBits: this.settings.resolutionBits,
      product: this.product,
    };
  }

  async writeLed(pwm) {
    for (const [register, value] of ledWrites(pwm, this.ledReady)) {
      await this.engine.write(LED_ADDRESS, [register, value]);
    }
    this.ledReady = true;
  }

  async shutdown() {
    try {
      await this.writeLed([0, 0, 0]);
    } catch {
      /* The cable may already be gone. */
    }
    await this.engine.transport.close();
  }
}

async function waitForSensor(engine) {
  const deadline = Date.now() + READY_MS;
  let last = null;
  while (Date.now() < deadline) {
    try {
      await engine.readRegister(MCP9600_ADDRESS, 0x20, 2);
      return;
    } catch (error) {
      last = error;
      await sleep(SETTLE_MS);
    }
  }
  const detail = last?.message ? ` ${last.message}` : "";
  throw new Error(`The temperature sensor did not answer.${detail}`);
}

let simulatedSerial = 0;

export function createSimulatedTemp1() {
  simulatedSerial += 1;
  const serial = simulatedSerial;
  const eui = Uint8Array.of(0x02, 0x00, 0x00, 0x00, (serial >> 8) & 0xff, serial & 0xff);
  const started = performance.now();
  const phase = serial * 0.8;
  return {
    kind: "sim",
    device: null,
    eui,
    product: PRODUCT_TEMPERATURE,
    id: `sim-${serial}`,
    label: probeLabel(eui, "SIM"),
    euiText: formatEui(eui),
    calibrationError: null,
    color: null,
    async refreshSettings() {},
    async setLed(color) {
      this.color = color;
    },
    async readFast() {
      const seconds = (performance.now() - started) / 1000;
      const hotC = 24.6 + Math.sin(seconds / 6 + phase) * 1.7 + Math.sin(seconds / 1.6) * 0.12;
      const coldC = 22.3 + Math.sin(seconds / 25 + phase) * 0.25;
      return {
        hotC,
        hotRawC: hotC,
        coldC,
        openCircuit: false,
        mode: "raw",
        type: "K",
        filter: 0,
        resolutionBits: 18,
        product: PRODUCT_TEMPERATURE,
      };
    },
    async close() {},
  };
}

export function ledWrites(pwm, initialized) {
  const writes = initialized ? [] : LED_INIT.map((pair) => [...pair]);
  writes.push([0x18, pwm[0]], [0x19, pwm[1]], [0x1a, pwm[2]]);
  return writes;
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function hex(byte) {
  return byte.toString(16).toUpperCase().padStart(2, "0");
}
