/** Shared sample log for the table and the graph. */

export const POLL_MS = 500;
export const MAX_SAMPLES = 30 * 60 * (1000 / POLL_MS);

export function createLog() {
  return {
    recording: false,
    startedAt: null,
    samples: [],
    columns: [],
  };
}

export function startLog(log, now) {
  if (log.samples.length >= MAX_SAMPLES) return false;
  log.recording = true;
  if (log.startedAt == null) log.startedAt = now;
  return true;
}

export function stopLog(log) {
  log.recording = false;
}

export function clearLog(log) {
  log.recording = false;
  log.startedAt = null;
  log.samples = [];
  log.columns = [];
}

/**
 * Append one row. `values` maps probe id to a number, or omits a probe that
 * missed this tick. Returns whether the column set changed and whether the
 * 30 minute cap stopped the recording.
 */
export function recordSample(log, probes, values, now) {
  const idle = { added: false, capped: false, structureChanged: false };
  if (!log.recording || log.startedAt == null) return idle;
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
  log.samples.push({ t: (now - log.startedAt) / 1000, values: row });
  const capped = log.samples.length >= MAX_SAMPLES;
  if (capped) log.recording = false;
  return { added: true, capped, structureChanged };
}
