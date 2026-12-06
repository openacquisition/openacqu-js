import assert from "node:assert/strict";
import test from "node:test";

import { INDICATOR_COLORS, indicatorColor } from "../assets/js/colors.js";
import { ledWrites } from "../assets/js/probes.js";
import { clearLog, createLog, recordSample, startLog } from "../assets/js/log.js";

test("indicator colors follow the probe palette and then repeat", () => {
  assert.deepEqual(
    INDICATOR_COLORS.map((color) => color.name),
    ["red", "yellow", "green", "blue", "magenta", "white"],
  );
  assert.equal(indicatorColor(0).css, "#ff0000");
  assert.deepEqual(indicatorColor(0).pwm, [217, 0, 0]);
  assert.deepEqual(indicatorColor(2).pwm, [0, 62, 0]);
  assert.deepEqual(indicatorColor(5).pwm, [72, 21, 85]);
  assert.equal(indicatorColor(6).name, "red");
  assert.equal(indicatorColor(7).css, "#ffff00");
  assert.equal(indicatorColor(-1).name, "white");
});

test("the first LED update enables the LP5817 and then writes PWM", () => {
  const first = ledWrites(indicatorColor(3).pwm, false);
  assert.deepEqual(first[0], [0x00, 0x01]);
  assert.deepEqual(first[2], [0x02, 0x07]);
  assert.deepEqual(first[3], [0x0f, 0x55]);
  assert.deepEqual(first.slice(-3), [
    [0x18, 0],
    [0x19, 0],
    [0x1a, 255],
  ]);
  assert.deepEqual(ledWrites([1, 2, 3], true), [
    [0x00, 0x01],
    [0x18, 1],
    [0x19, 2],
    [0x1a, 3],
  ]);
});

test("a sample column keeps the probe color", () => {
  const log = createLog();
  startLog(log);
  recordSample(
    log,
    [{ id: "a", label: "TMP1 A", color: indicatorColor(1) }],
    { a: 20 },
    0,
    0,
  );
  assert.equal(log.columns[0].color, "#ffff00");
  assert.equal(log.columns[0].colorName, "yellow");
  clearLog(log);
  assert.equal(log.columns.length, 0);
});
