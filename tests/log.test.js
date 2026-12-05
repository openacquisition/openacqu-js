import assert from "node:assert/strict";
import test from "node:test";

import { MAX_SAMPLES, clearLog, createLog, recordSample, startLog, stopLog } from "../assets/js/log.js";

const probes = [
  { id: "a", label: "TMP1 A" },
  { id: "b", label: "TMP1 B" },
];

test("start, stop, and clear share one sample log", () => {
  const log = createLog();
  assert.equal(recordSample(log, probes, { a: 1 }, 1000).added, false);
  startLog(log, 1000);
  const first = recordSample(log, [probes[0]], { a: 21.5 }, 1500);
  assert.equal(first.added, true);
  assert.equal(first.structureChanged, true);
  assert.equal(log.samples[0].t, 0.5);
  assert.equal(log.samples[0].values.a, 21.5);
  const second = recordSample(log, probes, { a: 22, b: 19 }, 2000);
  assert.equal(second.structureChanged, true);
  assert.equal(log.samples[1].values.a, 22);
  assert.equal(log.samples[1].values.b, 19);
  assert.equal(log.columns[0].color, null);
  assert.equal(log.columns[1].color, null);
  assert.equal(log.samples[0].values.b ?? null, null);
  stopLog(log);
  assert.equal(recordSample(log, probes, { a: 3, b: 4 }, 2500).added, false);
  assert.equal(log.samples.length, 2);
  clearLog(log);
  assert.equal(log.samples.length, 0);
  assert.equal(log.columns.length, 0);
  assert.equal(log.startedAt, null);
});

test("recording stops at the half-second cap", () => {
  const log = createLog();
  startLog(log, 0);
  let capped = false;
  for (let index = 0; index < MAX_SAMPLES; index += 1) {
    capped = recordSample(log, [probes[0]], { a: index }, (index + 1) * 500).capped;
  }
  assert.equal(log.samples.length, MAX_SAMPLES);
  assert.equal(capped, true);
  assert.equal(log.recording, false);
  assert.equal(startLog(log, 10_000), false);
});
