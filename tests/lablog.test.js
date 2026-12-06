import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_LAB_LOG,
  appendLabLog,
  clearLabLog,
  createLabLog,
  formatLabLogLine,
  subscribeLabLog,
} from "../assets/js/lablog.js";

test("lab log keeps a ring buffer of debug events", () => {
  const log = createLabLog({ limit: 3 });
  appendLabLog(log, "info", "one");
  appendLabLog(log, "warn", "two");
  appendLabLog(log, "error", "three", "detail");
  appendLabLog(log, "info", "four");
  assert.equal(log.entries.length, 3);
  assert.deepEqual(
    log.entries.map((entry) => entry.message),
    ["two", "three", "four"],
  );
  assert.equal(log.entries[1].level, "error");
  assert.equal(log.entries[1].detail, "detail");
});

test("formatLabLogLine includes time, level, and optional detail", () => {
  const line = formatLabLogLine({
    at: Date.UTC(2026, 0, 1, 12, 34, 56, 789),
    level: "warn",
    message: "I2C bus recovery",
    detail: "total 2",
  });
  assert.match(line, /WARN\s+I2C bus recovery · total 2$/);
});

test("subscribers hear appends and clears", () => {
  const log = createLabLog();
  const seen = [];
  const stop = subscribeLabLog(log, (entry) => {
    seen.push(entry?.message ?? null);
  });
  appendLabLog(log, "info", "hello");
  clearLabLog(log);
  stop();
  appendLabLog(log, "info", "ignored");
  assert.deepEqual(seen, ["hello", null]);
  assert.equal(MAX_LAB_LOG, 500);
});
