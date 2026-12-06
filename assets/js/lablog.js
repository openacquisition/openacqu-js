/** Debug event log for the lab console. Not for sample readings. */

export const MAX_LAB_LOG = 500;

export function createLabLog({ limit = MAX_LAB_LOG } = {}) {
  return {
    limit,
    entries: [],
    listeners: new Set(),
  };
}

export function appendLabLog(log, level, message, detail = null) {
  const entry = {
    at: Date.now(),
    level: normalizeLevel(level),
    message: String(message ?? ""),
    detail: detail == null || detail === "" ? null : String(detail),
  };
  log.entries.push(entry);
  if (log.entries.length > log.limit) {
    log.entries.splice(0, log.entries.length - log.limit);
  }
  for (const listener of log.listeners) listener(entry, log);
  return entry;
}

export function clearLabLog(log) {
  log.entries.length = 0;
  for (const listener of log.listeners) listener(null, log);
}

export function subscribeLabLog(log, listener) {
  log.listeners.add(listener);
  return () => log.listeners.delete(listener);
}

export function formatLabLogLine(entry) {
  const time = formatLogTime(entry.at);
  const level = entry.level.toUpperCase().padEnd(5, " ");
  const detail = entry.detail ? ` · ${entry.detail}` : "";
  return `${time}  ${level}  ${entry.message}${detail}`;
}

export function formatLogTime(at) {
  const date = new Date(at);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${hours}:${minutes}:${seconds}.${ms}`;
}

function normalizeLevel(level) {
  const text = String(level ?? "info").toLowerCase();
  if (text === "warn" || text === "warning") return "warn";
  if (text === "error") return "error";
  return "info";
}
