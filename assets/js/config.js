/** Lab settings that can be copied to and loaded from a Google Sheet. */

import { formatSamplePeriod, MIN_SAMPLE_MS, normalizeSamplePeriod } from "./log.js";

export const CONFIG_VERSION = 1;

export const KEYS = Object.freeze({
  version: "config.version",
  tableVisible: "lab.view.table.visible",
  graphVisible: "lab.view.graph.visible",
  logsVisible: "lab.view.logs.visible",
  readingInterval: "lab.reading.interval",
  detailsVisible: "tmp1.meter.details.visible",
  calibrationVisible: "tmp1.meter.calibration.visible",
});

export const DEFAULTS = Object.freeze({
  tableVisible: true,
  graphVisible: true,
  logsVisible: false,
  readingIntervalS: MIN_SAMPLE_MS / 1000,
  detailsVisible: false,
  calibrationVisible: false,
});

/** Current settings from the lab controls. */
export function readConfig(controls) {
  return {
    tableVisible: controls.table.checked,
    graphVisible: controls.graph.checked,
    logsVisible: controls.logs.checked,
    readingIntervalS: normalizeSamplePeriod(Number(controls.period.value)) / 1000,
    detailsVisible: controls.details.checked,
    calibrationVisible: controls.calibration.checked,
  };
}

/**
 * Merge sheet values onto the defaults.
 * Unknown keys are ignored. Invalid values leave that setting at its default.
 */
export function parseConfig(entries) {
  const settings = { ...DEFAULTS };
  const present = new Set();
  const skipped = [];
  let version = null;

  for (const [rawKey, rawValue] of entries) {
    const key = String(rawKey ?? "").trim();
    const value = String(rawValue ?? "").trim();
    if (!key || key === "key") continue;

    if (key === KEYS.version) {
      const parsed = Number(value);
      if (Number.isInteger(parsed) && parsed > 0) version = parsed;
      else skipped.push(key);
      continue;
    }

    if (key === KEYS.tableVisible) {
      const parsed = parseBoolean(value);
      if (parsed == null) skipped.push(key);
      else {
        settings.tableVisible = parsed;
        present.add("tableVisible");
      }
      continue;
    }

    if (key === KEYS.graphVisible) {
      const parsed = parseBoolean(value);
      if (parsed == null) skipped.push(key);
      else {
        settings.graphVisible = parsed;
        present.add("graphVisible");
      }
      continue;
    }

    if (key === KEYS.logsVisible) {
      const parsed = parseBoolean(value);
      if (parsed == null) skipped.push(key);
      else {
        settings.logsVisible = parsed;
        present.add("logsVisible");
      }
      continue;
    }

    if (key === KEYS.readingInterval) {
      const parsed = parseInterval(value);
      if (parsed == null) skipped.push(key);
      else {
        settings.readingIntervalS = parsed;
        present.add("readingInterval");
      }
      continue;
    }

    if (key === KEYS.detailsVisible) {
      const parsed = parseBoolean(value);
      if (parsed == null) skipped.push(key);
      else {
        settings.detailsVisible = parsed;
        present.add("detailsVisible");
      }
      continue;
    }

    if (key === KEYS.calibrationVisible) {
      const parsed = parseBoolean(value);
      if (parsed == null) skipped.push(key);
      else {
        settings.calibrationVisible = parsed;
        present.add("calibrationVisible");
      }
      continue;
    }
  }

  return { settings, present, skipped, version };
}

export function parseBoolean(value) {
  const text = String(value).trim().toLowerCase();
  if (text === "true") return true;
  if (text === "false") return false;
  return null;
}

export function parseInterval(value) {
  const number = Number(String(value).trim());
  if (!Number.isFinite(number)) return null;
  return normalizeSamplePeriod(number) / 1000;
}

/** Two-column table for Google Sheets paste. */
export function configSpreadsheet(settings) {
  const rows = [
    ["key", "value"],
    [KEYS.version, String(CONFIG_VERSION)],
    [KEYS.tableVisible, String(settings.tableVisible)],
    [KEYS.graphVisible, String(settings.graphVisible)],
    [KEYS.logsVisible, String(settings.logsVisible)],
    [KEYS.readingInterval, formatSamplePeriod(settings.readingIntervalS * 1000)],
    [KEYS.detailsVisible, String(settings.detailsVisible)],
    [KEYS.calibrationVisible, String(settings.calibrationVisible)],
  ];
  return `${rows.map((row) => row.map(sheetCell).join("\t")).join("\r\n")}\r\n`;
}

export function configSpreadsheetHtml(settings) {
  const rows = configSpreadsheet(settings)
    .split("\r\n")
    .filter((line) => line.length > 0)
    .map((line) => `<tr>${line.split("\t").map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`);
  return `<meta charset="utf-8"><table><tbody>${rows.join("")}</tbody></table>`;
}

/** Accept a full Sheets URL or a bare spreadsheet id. */
export function extractSheetId(input) {
  const text = String(input ?? "").trim();
  if (!text) return null;
  const fromPath = text.match(/\/spreadsheets\/d\/([A-Za-z0-9-_]+)/);
  if (fromPath) return fromPath[1];
  if (/^[A-Za-z0-9-_]+$/.test(text) && text.length >= 20) return text;
  return null;
}

export function sheetCsvUrl(sheetId) {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv`;
}

/** Parse a CSV export into [key, value] rows. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (quoted) {
      if (char === '"' && next === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (char === "\r") continue;
    if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += char;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => String(value).trim().length > 0));
}

export function entriesFromCsv(text) {
  const rows = parseCsv(text);
  if (rows.length === 0) throw new Error("The sheet is empty.");
  const header = rows[0].map((cell) => String(cell).trim().toLowerCase());
  if (header[0] !== "key" || header[1] !== "value") {
    throw new Error("The first row must be key and value.");
  }
  return rows.slice(1).map((row) => [row[0] ?? "", row[1] ?? ""]);
}

export function labUrlForSheet(sheetId, base = globalThis.location?.href) {
  const url = new URL(base);
  url.search = "";
  url.hash = "";
  url.searchParams.set("sheet", sheetId);
  return url.toString();
}

function sheetCell(value) {
  return String(value).replace(/[\t\r\n]/g, " ");
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
