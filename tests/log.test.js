import assert from "node:assert/strict";
import test from "node:test";

import { MAX_SAMPLES, MAX_SAMPLE_MS, MIN_SAMPLE_MS, clearLog, createLog, formatSamplePeriod, msUntilNextSample, nextSampleIndex, normalizeSamplePeriod, recordSample, spreadsheetHtml, spreadsheetTable, startLog, stopLog, withTimeGaps } from "../assets/js/log.js";

const probes = [
  { id: "a", label: "TMP1 A" },
  { id: "b", label: "TMP1 B" },
];

test("start, stop, and clear share one sample log", () => {
  const log = createLog();
  assert.equal(recordSample(log, probes, { a: 1 }, 0, 1000).added, false);
  startLog(log);
  const first = recordSample(log, [probes[0]], { a: 21.5 }, 0, 1000);
  assert.equal(first.added, true);
  assert.equal(first.structureChanged, true);
  assert.equal(log.samples[0].t, 0);
  assert.equal(log.samples[0].values.a, 21.5);
  const second = recordSample(log, probes, { a: 22, b: 19 }, 1, 1500);
  assert.equal(second.structureChanged, true);
  assert.equal(log.samples[1].values.a, 22);
  assert.equal(log.samples[1].t, 0.5);
  assert.equal(log.samples[1].values.b, 19);
  assert.equal(log.columns[0].color, null);
  assert.equal(log.columns[1].color, null);
  assert.equal(log.samples[0].values.b ?? null, null);
  stopLog(log);
  assert.equal(recordSample(log, probes, { a: 3, b: 4 }, 2, 2000).added, false);
  assert.equal(log.samples.length, 2);
  clearLog(log);
  assert.equal(log.samples.length, 0);
  assert.equal(log.columns.length, 0);
  assert.equal(log.origin, null);
  assert.equal(nextSampleIndex(log, 5000), 0);
});

test("a pause keeps the original clock and leaves a gap", () => {
  const log = createLog();
  startLog(log);
  recordSample(log, [probes[0]], { a: 20 }, 0, 10_000);
  recordSample(log, [probes[0]], { a: 21 }, 1, 10_500);
  recordSample(log, [probes[0]], { a: 22 }, 2, 11_000);
  stopLog(log);
  assert.equal(recordSample(log, [probes[0]], { a: 23 }, 3, 11_500).added, false);
  startLog(log);
  const resumedAt = 10_000 + 3200;
  assert.equal(nextSampleIndex(log, resumedAt), 7);
  assert.equal(msUntilNextSample(log, resumedAt), 300);
  recordSample(log, [probes[0]], { a: 24 }, 7, 10_000 + 3500);
  assert.deepEqual(
    log.samples.map((sample) => sample.t),
    [0, 0.5, 1, 3.5],
  );
  assert.equal(log.origin, 10_000);
  const gaps = withTimeGaps(log.samples);
  assert.deepEqual(gaps.times, [0, 0.5, 1, 1.5, 3.5]);
  assert.equal(gaps.rows[3], null);
  // One skipped slot stays connected; two or more still break the line.
  assert.deepEqual(withTimeGaps([
    { t: 0, periodS: 0.5 },
    { t: 1, periodS: 0.5 },
  ]).rows.includes(null), false);
  assert.equal(withTimeGaps([
    { t: 0, periodS: 0.5 },
    { t: 1.5, periodS: 0.5 },
  ]).rows[1], null);
  clearLog(log);
  assert.equal(log.origin, null);
  assert.equal(nextSampleIndex(log, resumedAt), 0);
});

test("recording stops at the half-second cap", () => {
  const log = createLog();
  startLog(log);
  let capped = false;
  for (let index = 0; index < MAX_SAMPLES; index += 1) {
    capped = recordSample(log, [probes[0]], { a: index }, index, index * 500).capped;
  }
  assert.equal(log.samples.length, MAX_SAMPLES);
  assert.equal(capped, true);
  assert.equal(log.recording, false);
  assert.equal(log.samples[1].t, 0.5);
  assert.equal(log.samples[MAX_SAMPLES - 1].t, (MAX_SAMPLES - 1) * 0.5);
  assert.equal(startLog(log), false);
});

test("the sheet copy is a tab-separated table", () => {
  const log = createLog();
  startLog(log);
  recordSample(log, probes, { a: 21.5 }, 0, 0);
  recordSample(log, probes, { a: 22 }, 1, 500);
  const text = spreadsheetTable(log);
  assert.equal(
    text,
    "Time (s)\tTMP1 A (°C)\tTMP1 B (°C)\r\n0.0\t21.500\t\r\n0.5\t22.000\t\r\n",
  );
  const html = spreadsheetHtml(log);
  assert.match(html, /<td>Time \(s\)<\/td><td>TMP1 A \(°C\)<\/td><td>TMP1 B \(°C\)<\/td>/);
  assert.match(html, /<td>0.5<\/td><td>22.000<\/td><td><\/td>/);
});

test("the record period snaps to half-second steps and keeps one clock", () => {
  assert.equal(normalizeSamplePeriod(0.2), MIN_SAMPLE_MS);
  assert.equal(normalizeSamplePeriod(0.8), 1000);
  assert.equal(normalizeSamplePeriod(1.5), 1500);
  assert.equal(normalizeSamplePeriod(90_000), MAX_SAMPLE_MS);
  assert.equal(formatSamplePeriod(500), "0.5");
  assert.equal(formatSamplePeriod(2000), "2");
  const log = createLog();
  log.periodMs = 2000;
  startLog(log);
  recordSample(log, probes, { a: 20 }, 0, 0);
  assert.equal(log.samples[0].t, 0);
  assert.equal(nextSampleIndex(log, 1200), 1);
  assert.equal(msUntilNextSample(log, 1200), 800);
  recordSample(log, probes, { a: 21 }, 1, 2000);
  assert.equal(log.samples[1].t, 2);
  log.periodMs = 5000;
  assert.equal(nextSampleIndex(log, 2400), 1);
  assert.equal(msUntilNextSample(log, 2400), 2600);
  recordSample(log, probes, { a: 22 }, 1, 5000);
  assert.deepEqual(
    log.samples.map((sample) => sample.t),
    [0, 2, 5],
  );
  clearLog(log);
  assert.equal(log.periodMs, 5000);
});
