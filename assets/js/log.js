/** Shared sample log for the table and the graph. */

export const POLL_MS = 500;
export const MIN_SAMPLE_MS = 500;
export const MAX_SAMPLE_MS = 86_400 * 1000;
export const SAMPLE_STEP_MS = 500;
export const MAX_SAMPLES = 30 * 60 * (1000 / POLL_MS);

export function createLog() {
  return {
    recording: false,
    origin: null,
    periodMs: MIN_SAMPLE_MS,
    samples: [],
    columns: [],
  };
}

/** Snap a requested interval onto the 0.5 s grid, between 0.5 s and 86400 s. */
export function normalizeSamplePeriod(seconds) {
  if (!Number.isFinite(seconds)) return MIN_SAMPLE_MS;
  const steps = Math.round(seconds / (SAMPLE_STEP_MS / 1000));
  const periodMs = steps * SAMPLE_STEP_MS;
  return Math.min(MAX_SAMPLE_MS, Math.max(MIN_SAMPLE_MS, periodMs));
}

export function formatSamplePeriod(periodMs) {
  const seconds = periodMs / 1000;
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1);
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
  const period = log.periodMs;
  const elapsed = now - log.origin;
  let index = Math.ceil((elapsed - 20) / period);
  if (!Number.isFinite(index) || index < 0) index = 0;
  const lastT = log.samples.length ? log.samples[log.samples.length - 1].t : -Infinity;
  while (index * period / 1000 <= lastT + 1e-9) index += 1;
  return index;
}

/** Milliseconds until the next grid reading. Zero means it is due now. */
export function msUntilNextSample(log, now) {
  if (log.origin == null) return 0;
  const index = nextSampleIndex(log, now);
  return Math.max(0, log.origin + index * log.periodMs - now);
}

/** Sample time is the reading index times the record period, starting at 0. */
export function sampleTime(index, periodMs) {
  return index * periodMs / 1000;
}

export function formatSampleTime(seconds) {
  return seconds.toFixed(1);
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
  if (!Number.isInteger(index) || index < 0) return idle;
  const t = sampleTime(index, log.periodMs);
  const lastT = log.samples.length ? log.samples[log.samples.length - 1].t : -Infinity;
  if (t <= lastT + 1e-9) return idle;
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
  log.samples.push({ t, periodS: log.periodMs / 1000, values: row });
  const capped = log.samples.length >= MAX_SAMPLES;
  if (capped) log.recording = false;
  return { added: true, capped, structureChanged };
}

/**
 * Place a null between readings that skipped two or more periods, so a line
 * breaks across a real pause. A single missed slot (HID overrun or a
 * background-tab 1 s timer) stays connected on the graph.
 */
export function withTimeGaps(samples) {
  const times = [];
  const rows = [];
  let previous = null;
  for (const sample of samples) {
    const step = sample.periodS ?? MIN_SAMPLE_MS / 1000;
    if (previous != null && sample.t - previous > 2 * step + 1e-6) {
      times.push(previous + step);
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
