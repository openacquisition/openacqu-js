/** Shared sample log for the table and the graph. */

export const POLL_MS = 500;
export const MAX_SAMPLES = 30 * 60 * (1000 / POLL_MS);

const PERIOD_S = POLL_MS / 1000;

export function createLog() {
  return {
    recording: false,
    origin: null,
    lastIndex: -1,
    samples: [],
    columns: [],
  };
}

export function startLog(log) {
  if (log.samples.length >= MAX_SAMPLES) return false;
  log.recording = true;
  return true;
}

export function stopLog(log) {
  log.recording = false;
}

export function clearLog(log) {
  log.recording = false;
  log.origin = null;
  log.lastIndex = -1;
  log.samples = [];
  log.columns = [];
}

/**
 * Grid slot for the next reading. The first sample is slot 0. After that,
 * the slot is the next period boundary on the clock established by that sample.
 * A reading up to 20 ms late still belongs to the boundary it just missed.
 */
export function nextSampleIndex(log, now) {
  if (log.origin == null) return 0;
  const elapsed = now - log.origin;
  const index = Math.ceil((elapsed - 20) / POLL_MS);
  return Math.max(0, index, log.lastIndex + 1);
}

/** Milliseconds until the next grid reading. Zero means it is due now. */
export function msUntilNextSample(log, now) {
  if (log.origin == null) return 0;
  const index = nextSampleIndex(log, now);
  return Math.max(0, log.origin + index * POLL_MS - now);
}

/** Sample time is the reading index times the poll period, starting at 0. */
export function sampleTime(index) {
  return index * PERIOD_S;
}

export function formatSampleTime(seconds) {
  const fraction = String(PERIOD_S).split(".")[1] ?? "";
  return seconds.toFixed(fraction.length);
}

/**
 * Append the reading for grid slot `index`. The first slot anchors the clock
 * at `now`. Later slots keep that clock, so a pause leaves a gap instead of
 * closing the timeline. Returns whether the column set changed and whether
 * the 30 minute cap stopped the recording.
 */
export function recordSample(log, probes, values, index, now) {
  const idle = { added: false, capped: false, structureChanged: false };
  if (!log.recording) return idle;
  if (!Number.isInteger(index) || index < 0 || index <= log.lastIndex) return idle;
  if (log.samples.length >= MAX_SAMPLES) {
    log.recording = false;
    return { added: false, capped: true, structureChanged: false };
  }
  if (probes.length === 0 && log.columns.length === 0) return idle;
  let structureChanged = false;
  for (const probe of probes) {
    if (!log.columns.some((column) => column.id === probe.id)) {
      log.columns.push({
        id: probe.id,
        label: probe.label,
        color: probe.color?.css ?? null,
        colorName: probe.color?.name ?? null,
      });
      structureChanged = true;
    }
  }
  const row = {};
  for (const column of log.columns) {
    const value = values[column.id];
    row[column.id] = Number.isFinite(value) ? value : null;
  }
  if (log.origin == null) log.origin = now ?? 0;
  log.lastIndex = index;
  log.samples.push({ t: sampleTime(index), values: row });
  const capped = log.samples.length >= MAX_SAMPLES;
  if (capped) log.recording = false;
  return { added: true, capped, structureChanged };
}

/** Place a null between readings that skipped one or more periods, so a line breaks across a pause. */
export function withTimeGaps(samples) {
  const times = [];
  const rows = [];
  let previous = null;
  for (const sample of samples) {
    if (previous != null && sample.t - previous > PERIOD_S + 1e-6) {
      times.push(previous + PERIOD_S);
      rows.push(null);
    }
    times.push(sample.t);
    rows.push(sample);
    previous = sample.t;
  }
  return { times, rows };
}

function sheetCell(value) {
  return String(value).replace(/[\t\r\n]/g, " ");
}

/** Tab-separated text. Google Sheets splits this into cells on paste. */
export function spreadsheetTable(log) {
  const header = ["Time (s)", ...log.columns.map((column) => `${column.label} (°C)`)];
  const lines = [header.map(sheetCell)];
  for (const sample of log.samples) {
    lines.push([
      formatSampleTime(sample.t),
      ...log.columns.map((column) => {
        const value = sample.values[column.id];
        return value == null ? "" : value.toFixed(3);
      }),
    ]);
  }
  return `${lines.map((line) => line.join("\t")).join("\r\n")}\r\n`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** HTML table, which Google Sheets prefers when both clipboard types are present. */
export function spreadsheetHtml(log) {
  const rows = spreadsheetTable(log)
    .split("\r\n")
    .filter((line) => line.length > 0)
    .map((line) => `<tr>${line.split("\t").map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`);
  return `<meta charset="utf-8"><table><tbody>${rows.join("")}</tbody></table>`;
}
