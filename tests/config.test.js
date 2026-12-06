import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CONFIG_VERSION,
  DEFAULTS,
  KEYS,
  configSpreadsheet,
  entriesFromCsv,
  extractSheetId,
  labUrlForSheet,
  parseBoolean,
  parseConfig,
  parseCsv,
  parseInterval,
  sheetCsvUrl,
} from "../assets/js/config.js";

test("config spreadsheet uses namespaced keys and a version", () => {
  const text = configSpreadsheet({
    tableVisible: true,
    graphVisible: false,
    logsVisible: true,
    readingIntervalS: 2,
    detailsVisible: false,
    calibrationVisible: true,
  });
  assert.match(text, new RegExp(`^key\\tvalue\\r\\n`));
  assert.match(text, new RegExp(`${KEYS.version}\\t${CONFIG_VERSION}`));
  assert.match(text, new RegExp(`${KEYS.tableVisible}\\ttrue`));
  assert.match(text, new RegExp(`${KEYS.graphVisible}\\tfalse`));
  assert.match(text, new RegExp(`${KEYS.logsVisible}\\ttrue`));
  assert.match(text, new RegExp(`${KEYS.readingInterval}\\t2`));
  assert.match(text, new RegExp(`${KEYS.detailsVisible}\\tfalse`));
  assert.match(text, new RegExp(`${KEYS.calibrationVisible}\\ttrue`));
});

test("parseConfig fills defaults for missing keys", () => {
  const parsed = parseConfig([
    [KEYS.version, "1"],
    [KEYS.graphVisible, "false"],
  ]);
  assert.equal(parsed.settings.tableVisible, DEFAULTS.tableVisible);
  assert.equal(parsed.settings.graphVisible, false);
  assert.equal(parsed.settings.logsVisible, false);
  assert.equal(parsed.settings.readingIntervalS, DEFAULTS.readingIntervalS);
  assert.equal(parsed.settings.detailsVisible, DEFAULTS.detailsVisible);
  assert.equal(parsed.settings.calibrationVisible, DEFAULTS.calibrationVisible);
  assert.equal(parsed.present.has("graphVisible"), true);
  assert.equal(parsed.present.has("readingInterval"), false);
  assert.equal(parsed.version, 1);
});

test("lab.view.logs.visible can be loaded from a sheet", () => {
  const parsed = parseConfig([[KEYS.logsVisible, "true"]]);
  assert.equal(parsed.settings.logsVisible, true);
  assert.equal(parsed.present.has("logsVisible"), true);
});

test("lab.reading.interval snaps onto the half-second grid", () => {
  assert.equal(parseInterval("1.2"), 1);
  assert.equal(parseInterval("0.5"), 0.5);
  assert.equal(parseInterval("nope"), null);
  const parsed = parseConfig([[KEYS.readingInterval, "1.7"]]);
  assert.equal(parsed.settings.readingIntervalS, 1.5);
  assert.equal(parsed.present.has("readingInterval"), true);
});

test("invalid booleans are skipped", () => {
  assert.equal(parseBoolean("TRUE"), true);
  assert.equal(parseBoolean("False"), false);
  assert.equal(parseBoolean("yes"), null);
  const parsed = parseConfig([[KEYS.tableVisible, "maybe"]]);
  assert.equal(parsed.settings.tableVisible, true);
  assert.deepEqual(parsed.skipped, [KEYS.tableVisible]);
});

test("unknown keys are ignored", () => {
  const parsed = parseConfig([
    ["future.probe.gain", "2"],
    [KEYS.detailsVisible, "true"],
  ]);
  assert.equal(parsed.settings.detailsVisible, true);
  assert.equal(parsed.present.has("detailsVisible"), true);
});

test("sheet ids are taken from common Google URLs", () => {
  const id = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms";
  assert.equal(extractSheetId(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`), id);
  assert.equal(extractSheetId(id), id);
  assert.equal(extractSheetId("https://example.com/not-a-sheet"), null);
  assert.equal(sheetCsvUrl(id), `https://docs.google.com/spreadsheets/d/${id}/export?format=csv`);
  assert.equal(
    labUrlForSheet(id, "https://openacquisition.github.io/lab.html?x=1#hash"),
    `https://openacquisition.github.io/lab.html?sheet=${id}`,
  );
});

test("CSV config rows survive quoted commas", () => {
  const csv = 'key,value\r\nlab.view.table.visible,true\r\nnote,"hello, world"\r\n';
  assert.deepEqual(parseCsv(csv), [
    ["key", "value"],
    ["lab.view.table.visible", "true"],
    ["note", "hello, world"],
  ]);
  const entries = entriesFromCsv(`key,value\r\n${KEYS.version},1\r\n${KEYS.tableVisible},false\r\n`);
  const parsed = parseConfig(entries);
  assert.equal(parsed.settings.tableVisible, false);
});
