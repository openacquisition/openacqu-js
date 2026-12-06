import { createChart } from "./chart.js";
import { indicatorColor } from "./colors.js";
import {
  configSpreadsheet,
  configSpreadsheetHtml,
  entriesFromCsv,
  extractSheetId,
  labUrlForSheet,
  parseConfig,
  readConfig,
  sheetCsvUrl,
} from "./config.js";
import { MAX_SAMPLES, POLL_MS, clearLog, createLog, formatSamplePeriod, formatSampleTime, msUntilNextSample, nextSampleIndex, normalizeSamplePeriod, recordSample, spreadsheetHtml, spreadsheetTable, startLog, stopLog } from "./log.js";
import {
  appendLabLog,
  clearLabLog,
  createLabLog,
  formatLabLogLine,
  subscribeLabLog,
} from "./lablog.js";
import { createSimulatedTemp1, openTemp1 } from "./probes.js";
import { USB_PID, USB_VID } from "./protocol.js";

const FILTERS = [{ vendorId: USB_VID, productId: USB_PID }];
const FACTS = [
  ["cold", "Cold junction"],
  ["type", "Type"],
  ["filter", "Filter"],
  ["resolution", "Resolution"],
  ["product", "Product"],
];

const probes = new Map();
const log = createLog();
const labLog = createLabLog();
const meters = document.querySelector("#meters");
const chart = createChart(document.querySelector("#chart"));
const note = document.querySelector("#transport-note");
const carouselIndex = document.querySelector("#carousel-index");
const labConsole = document.querySelector("#lab-console");

let meterTimer = null;
let recordTimer = null;
let recordDue = false;
let inFlight = false;
let tick = 0;
let view = "meter";
let colorCount = 0;
let configLocked = false;
let intervalLocked = false;
let consolePinned = true;

const hidAvailable = typeof navigator !== "undefined" && navigator.hid != null;
const connectButton = document.querySelector("#connect");
const reconnectButton = document.querySelector("#reconnect");
const periodInput = document.querySelector("#sample-period");
const configControls = {
  table: document.querySelector("#enable-table"),
  graph: document.querySelector("#enable-graph"),
  logs: document.querySelector("#enable-logs"),
  details: document.querySelector("#show-meter-details"),
  calibration: document.querySelector("#show-calibration"),
  period: periodInput,
};
const configStatus = document.querySelector("#config-status");
const configLabLink = document.querySelector("#config-lab-link");
const configLabUrl = document.querySelector("#config-lab-url");
const configSheetUrl = document.querySelector("#config-sheet-url");
const sheetParam = new URLSearchParams(window.location.search).get("sheet");

if (!hidAvailable) {
  connectButton.disabled = true;
  reconnectButton.disabled = true;
  setNote("This browser has no WebHID. Add a simulated TMP1 to use the lab.");
  writeLabLog("warn", "WebHID is unavailable in this browser.");
} else {
  writeLabLog("info", "Lab ready. Connect a TMP1 or add a simulated probe.");
}

connectButton.addEventListener("click", () => {
  void runAction(connectButton, async () => {
    writeLabLog("info", "Connect probe requested.");
    const devices = await navigator.hid.requestDevice({ filters: FILTERS });
    if (devices.length === 0) {
      setNote("No probe was selected.");
      writeLabLog("warn", "No probe was selected.");
      return;
    }
    for (const device of devices) await attachDevice(device);
  });
});

reconnectButton.addEventListener("click", () => {
  void runAction(reconnectButton, async () => {
    writeLabLog("info", "Reconnect requested.");
    const devices = (await navigator.hid.getDevices()).filter(
      (device) => device.vendorId === USB_VID && device.productId === USB_PID,
    );
    if (devices.length === 0) {
      setNote("Chrome has not been allowed to use a probe yet. Use Connect probe.");
      writeLabLog("warn", "No previously authorized probes found.");
      return;
    }
    for (const device of devices) await attachDevice(device);
  });
});

document.querySelector("#simulate").addEventListener("click", () => {
  addProbe(createSimulatedTemp1());
  setNote("");
});

document.querySelector("#start").addEventListener("click", () => {
  if (log.samples.length >= MAX_SAMPLES) return;
  if (!startLog(log)) return;
  writeLabLog("info", `Recording started every ${formatSamplePeriod(log.periodMs)} s.`);
  armRecording();
  updateControls();
});

document.querySelector("#stop").addEventListener("click", () => {
  stopLog(log);
  recordDue = false;
  clearRecordTimer();
  writeLabLog("info", "Recording stopped.");
  updateControls();
});

document.querySelector("#copy-table").addEventListener("click", () => {
  void copyTable();
});

periodInput.addEventListener("change", () => {
  if (intervalLocked) {
    periodInput.value = formatSamplePeriod(log.periodMs);
    return;
  }
  log.periodMs = normalizeSamplePeriod(Number(periodInput.value));
  periodInput.value = formatSamplePeriod(log.periodMs);
  writeLabLog("info", `Record interval set to ${formatSamplePeriod(log.periodMs)} s.`);
  if (!log.recording) return;
  recordDue = false;
  clearRecordTimer();
  armRecording();
});

document.querySelector("#copy-config").addEventListener("click", () => {
  void copyConfig();
});

document.querySelector("#test-config-link").addEventListener("click", () => {
  void testConfigLink();
});

document.querySelector("#load-config").addEventListener("click", () => {
  void loadConfigFromField();
});

const clearModal = document.querySelector("#clear-modal");

document.querySelector("#clear").addEventListener("click", () => {
  document.querySelector("#clear-modal-body").textContent = log.recording
    ? "This stops recording and removes the samples from the table and graph."
    : "This removes the recorded samples from the table and graph.";
  globalThis.bootstrap.Modal.getOrCreateInstance(clearModal).show();
});

document.querySelector("#confirm-clear").addEventListener("click", () => {
  clearRecording();
  writeLabLog("info", "Recorded samples cleared.");
  globalThis.bootstrap.Modal.getInstance(clearModal)?.hide();
});

document.querySelector("#clear-lab-log").addEventListener("click", () => {
  clearLabLog(labLog);
  renderLabConsole();
});

labConsole.addEventListener("scroll", () => {
  const slack = 24;
  consolePinned = labConsole.scrollTop + labConsole.clientHeight >= labConsole.scrollHeight - slack;
});

subscribeLabLog(labLog, () => {
  renderLabConsole();
});

document.querySelector("#lab-tabs").addEventListener("shown.bs.tab", (event) => {
  view = event.target.dataset.view;
  if (view === "graph") {
    updateGraphEmpty();
    chart.sync(log);
  }
  if (view === "meter") updateCarouselIndex();
  if (view === "logs") {
    renderLabConsole();
    stickConsoleToBottom(true);
  }
});

for (const input of document.querySelectorAll("#enable-table, #enable-graph, #enable-logs")) {
  input.addEventListener("change", applyViewSettings);
}

document.querySelector("#show-meter-details").addEventListener("change", applyMeterDetails);
document.querySelector("#show-calibration").addEventListener("change", applyCalibration);

document.querySelector("#meter-prev").addEventListener("click", () => scrollMeters(-1));
document.querySelector("#meter-next").addEventListener("click", () => scrollMeters(1));
meters.addEventListener("scroll", () => updateCarouselIndex(), { passive: true });

window.addEventListener("resize", () => {
  if (view === "graph") chart.sync(log);
  updateCarouselIndex();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    writeLabLog(
      "warn",
      "Lab tab is in the background. Browsers throttle timers, so recording may skip 0.5 s slots.",
    );
    return;
  }
  writeLabLog("info", "Lab tab is visible again.");
  if (log.recording) {
    clearRecordTimer();
    void poll(true);
  } else if (probes.size > 0) {
    void poll(false);
  }
  if (view === "graph") chart.sync(log);
});

if (hidAvailable) {
  navigator.hid.addEventListener("disconnect", (event) => {
    for (const probe of probes.values()) {
      if (probe.device === event.device) {
        writeLabLog("warn", `${probe.label} disconnected from USB.`);
        removeProbe(probe.id, { silent: true });
      }
    }
  });
}

showView("meter");
applyViewSettings();
applyMeterDetails();
applyCalibration();
updatePeriodLock();
updateControls();
updateEmpty();
updateGraphEmpty();
renderLabConsole();
void bootstrapSharedConfig();

async function runAction(button, action) {
  button.disabled = true;
  try {
    await action();
  } catch (error) {
    if (error?.name === "NotFoundError") {
      setNote("No probe was selected.");
      writeLabLog("warn", "No probe was selected.");
    } else {
      const message = error?.message || "Could not open the probe.";
      setNote(message);
      writeLabLog("error", "Probe open failed.", message);
    }
  } finally {
    button.disabled = !hidAvailable;
  }
}

async function attachDevice(device) {
  if ([...probes.values()].some((probe) => probe.device === device)) {
    setNote("That probe is already open.");
    writeLabLog("warn", "That probe is already open.", device.productName || "");
    return;
  }
  setNote("Opening probe…");
  writeLabLog("info", "Opening probe…", device.productName || "");
  const probe = await openTemp1(device);
  if (probes.has(probe.id)) {
    await probe.close();
    setNote("That probe is already open.");
    writeLabLog("warn", "That probe is already open.", probe.euiText);
    return;
  }
  addProbe(probe);
  setNote("");
}

function addProbe(probe) {
  probe.color = indicatorColor(colorCount);
  colorCount += 1;
  probe._seenRecoveries = probe.engine?.recoveries ?? 0;
  probe._openCircuit = null;
  probes.set(probe.id, probe);
  meters.append(buildMeter(probe));
  writeLabLog(
    "info",
    probe.kind === "sim" ? `Added ${probe.label}.` : `Connected ${probe.label}.`,
    probe.euiText,
  );
  void probe.setLed(probe.color).catch((error) => {
    const message = `${probe.label} is reading, but its LED stayed off. ${error?.message || ""}`.trim();
    setNote(message);
    writeLabLog("warn", `${probe.label}: LED stay-on failed.`, error?.message || "");
  });
  updateEmpty();
  updateCarouselIndex();
  ensureMeterTimer();
  if (log.recording) armRecording();
  updateControls();
}

function removeProbe(id, { silent = false } = {}) {
  const probe = probes.get(id);
  if (!probe) return;
  probes.delete(id);
  meters.querySelector(`[data-probe="${cssEscape(id)}"]`)?.remove();
  void probe.close();
  if (!silent) writeLabLog("info", `Disconnected ${probe.label}.`, probe.euiText);
  updateEmpty();
  updateCarouselIndex();
  if (probes.size === 0) {
    clearInterval(meterTimer);
    meterTimer = null;
    recordDue = false;
    clearRecordTimer();
  }
  updateControls();
}

function buildMeter(probe) {
  const article = document.createElement("article");
  article.className = "meter";
  article.dataset.probe = probe.id;
  if (probe.kind === "sim") article.classList.add("is-sim");

  const top = document.createElement("header");
  top.className = "meter-top";
  const titles = document.createElement("div");
  const name = document.createElement("p");
  name.className = "meter-name";
  const led = document.createElement("span");
  led.className = "led";
  led.style.color = probe.color.css;
  led.title = probe.color.name;
  led.setAttribute("aria-hidden", "true");
  name.append(led, document.createTextNode(probe.label));
  const eui = document.createElement("p");
  eui.className = "meter-eui";
  eui.textContent = probe.euiText;
  titles.append(name, eui);
  const disconnect = document.createElement("button");
  disconnect.type = "button";
  disconnect.className = "text-button";
  disconnect.textContent = "Disconnect";
  disconnect.addEventListener("click", () => removeProbe(probe.id));
  top.append(titles, disconnect);

  const digits = document.createElement("p");
  digits.className = "digits";
  const value = document.createElement("span");
  value.dataset.value = "";
  value.textContent = "—";
  const unit = document.createElement("span");
  unit.className = "unit";
  unit.textContent = "°C";
  digits.append(value, unit);

  const mode = document.createElement("p");
  mode.className = "mode";
  mode.dataset.mode = "";
  mode.textContent = probe.kind === "sim" ? "simulated · raw" : "waiting";

  const banner = document.createElement("p");
  banner.className = "banner";
  banner.dataset.banner = "";
  banner.hidden = true;

  const facts = document.createElement("dl");
  facts.className = "facts";
  for (const [key, label] of FACTS) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = label;
    const detail = document.createElement("dd");
    detail.dataset.fact = key;
    detail.textContent = "—";
    row.append(term, detail);
    facts.append(row);
  }
  const details = document.createElement("div");
  details.className = "meter-details";
  const rule = document.createElement("hr");
  details.append(rule, facts);

  const calibration = buildCalibration(probe);
  article.append(top, digits, mode, banner, details, calibration);
  renderCalibration(article, probe);
  return article;
}

function buildCalibration(probe) {
  const section = document.createElement("section");
  section.className = "meter-cal";
  section.setAttribute("aria-label", "Calibration");
  const rule = document.createElement("hr");
  const title = document.createElement("p");
  title.className = "cal-title";
  title.textContent = "Calibration";
  const facts = document.createElement("dl");
  facts.className = "facts cal-facts";
  for (const [key, label] of [
    ["status", "Status"],
    ["ice", "Ice"],
    ["boil", "Boil"],
    ["offset", "Offset"],
    ["slope", "Slope"],
  ]) {
    const row = document.createElement("div");
    row.dataset.calRow = key;
    const term = document.createElement("dt");
    term.textContent = label;
    const detail = document.createElement("dd");
    detail.dataset.cal = key;
    detail.textContent = "—";
    row.append(term, detail);
    facts.append(row);
  }
  const actions = document.createElement("div");
  actions.className = "cal-actions";
  const ice = document.createElement("button");
  ice.type = "button";
  ice.className = "text-button cal-button";
  ice.textContent = "Ice";
  ice.addEventListener("click", () => {
    void storeCalibration(probe, section, "ice");
  });
  const pressure = document.createElement("label");
  pressure.className = "cal-pressure";
  const pressureName = document.createElement("span");
  pressureName.textContent = "Pressure";
  const pressureInput = document.createElement("input");
  pressureInput.type = "number";
  pressureInput.min = "30";
  pressureInput.max = "110";
  pressureInput.step = "0.001";
  pressureInput.inputMode = "decimal";
  pressureInput.value = "101.325";
  pressureInput.setAttribute("aria-label", "Absolute pressure for boil calibration in kilopascals");
  const pressureUnit = document.createElement("span");
  pressureUnit.textContent = "kPa";
  pressure.append(pressureName, pressureInput, pressureUnit);
  const boil = document.createElement("button");
  boil.type = "button";
  boil.className = "text-button cal-button";
  boil.textContent = "Boil";
  boil.addEventListener("click", () => {
    void storeCalibration(probe, section, "boil");
  });
  actions.append(ice, pressure, boil);
  const note = document.createElement("p");
  note.className = "cal-note";
  note.setAttribute("role", "status");
  section.append(rule, title, facts, actions, note);
  return section;
}

function renderCalibration(article, probe) {
  const record = probe.calibration;
  const damaged = Boolean(probe.calibrationError);
  setCal(article, "status", calibrationStatus(record, damaged));
  setCal(article, "ice", record?.icePresent ? formatPoint(record.iceReadingMdeg, record.iceTrueMdeg, record.iceAt) : "—");
  setCal(
    article,
    "boil",
    record?.boilPresent
      ? `${formatPoint(record.boilReadingMdeg, record.boilTrueMdeg, record.boilAt)} · ${(record.pressurePa / 1000).toFixed(3)} kPa`
      : "—",
  );
  const complete = Boolean(record?.coefficientsValid);
  setCal(article, "offset", complete ? `${formatMdeg(record.offsetMdeg)} °C` : "—");
  setCal(article, "slope", complete ? (record.slopePpm / 1_000_000).toFixed(6) : "—");
  article.querySelector("[data-cal-row='offset']").hidden = !complete;
  article.querySelector("[data-cal-row='slope']").hidden = !complete;
}

function calibrationStatus(record, damaged) {
  if (damaged) return "Damaged";
  if (!record) return "Uncalibrated";
  if (record.coefficientsValid) return "Calibrated";
  return "Incomplete";
}

function formatPoint(readingMdeg, trueMdeg, at) {
  const when = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(at * 1000));
  return `${formatMdeg(readingMdeg)} °C → ${formatMdeg(trueMdeg)} °C · ${when}`;
}

function formatMdeg(mdeg) {
  return (mdeg / 1000).toFixed(3);
}

function setCal(article, key, text) {
  article.querySelector(`[data-cal="${key}"]`).textContent = text;
}

async function storeCalibration(probe, section, kind) {
  const buttons = section.querySelectorAll(".cal-button");
  const note = section.querySelector(".cal-note");
  const article = section.closest(".meter");
  for (const button of buttons) button.disabled = true;
  note.textContent = "";
  note.classList.remove("is-error");
  try {
    const candidate = kind === "ice" ? await probe.prepareIce() : await probe.prepareBoil(readPressure(section));
    const present = kind === "ice" ? probe.calibration?.icePresent : probe.calibration?.boilPresent;
    if (present && !window.confirm(replaceCalibrationMessage(kind, probe.calibration, candidate))) {
      writeLabLog("info", `${probe.label}: ${kind} calibration cancelled.`);
      return;
    }
    await probe.commitCalibration(candidate);
    renderCalibration(article, probe);
    note.textContent = kind === "ice" ? "Ice point stored." : "Boil point stored.";
    writeLabLog("info", `${probe.label}: ${kind} calibration stored.`);
  } catch (error) {
    note.textContent = error?.message || "The point was not stored.";
    note.classList.add("is-error");
    writeLabLog("error", `${probe.label}: ${kind} calibration failed.`, error?.message || "");
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

function readPressure(section) {
  const value = Number(section.querySelector(".cal-pressure input").value);
  if (!Number.isFinite(value)) throw new Error("Enter the absolute pressure in kPa.");
  return value;
}

function replaceCalibrationMessage(kind, existing, candidate) {
  const stored = kind === "ice" ? existing.iceReadingMdeg : existing.boilReadingMdeg;
  const next = kind === "ice" ? candidate.iceReadingMdeg : candidate.boilReadingMdeg;
  const name = kind === "ice" ? "ice" : "boiling";
  return `Replace the stored ${name} point of ${formatMdeg(stored)} °C with ${formatMdeg(next)} °C?`;
}

function ensureMeterTimer() {
  if (meterTimer || probes.size === 0) return;
  meterTimer = setInterval(() => {
    void poll(false);
  }, POLL_MS);
}

function clearRecordTimer() {
  if (recordTimer == null) return;
  clearTimeout(recordTimer);
  recordTimer = null;
}

function armRecording() {
  if (recordTimer != null || !log.recording || probes.size === 0) return;
  const wait = msUntilNextSample(log, performance.now());
  recordTimer = setTimeout(() => {
    recordTimer = null;
    void poll(true);
  }, wait);
}

async function poll(record) {
  if (record) recordDue = true;
  if (inFlight || probes.size === 0) return;
  inFlight = true;
  try {
    do {
      const take = recordDue && log.recording;
      recordDue = false;
      const started = performance.now();
      tick += 1;
      const detailed = tick % 4 === 1;
      const entries = [...probes.values()];
      const settled = await Promise.all(
        entries.map(async (probe) => {
          try {
            if (detailed) {
              await probe.refreshSettings();
              // Soft keep-alive: the LP5817 can lose CHIP_EN after a long run.
              await probe.restoreLed();
            }
            return [probe, await probe.readFast()];
          } catch (error) {
            return [probe, { error }];
          }
        }),
      );
      const values = {};
      for (const [probe, reading] of settled) {
        noteProbeRecoveries(probe);
        if (reading.error) {
          markMeterError(probe.id);
          values[probe.id] = null;
          writeLabLog("error", `${probe.label}: read failed.`, reading.error?.message || "");
          // Bus cancel can shut the LP5817 down; rebuild it on the next chance.
          void probe.restoreLed({ reinit: true }).catch((error) => {
            writeLabLog("warn", `${probe.label}: LED restore failed.`, error?.message || "");
          });
        } else {
          noteOpenCircuit(probe, reading);
          updateMeter(probe.id, reading);
          values[probe.id] = reading.hotC;
        }
      }
      if (!take || !log.recording) continue;
      const finished = performance.now();
      let index = log.origin == null ? 0 : nextSampleIndex(log, started);
      if (log.origin != null && finished >= log.origin + (index + 1) * log.periodMs) {
        index = nextSampleIndex(log, finished);
      }
      const outcome = recordSample(log, entries, values, index, finished);
      if (outcome.added) {
        updateGraphEmpty();
        if (outcome.structureChanged) rebuildTable();
        else appendRow(log.samples[log.samples.length - 1]);
        if (view === "graph") chart.sync(log);
      }
      if (outcome.capped) {
        writeLabLog("warn", `Recording capped at ${MAX_SAMPLES} samples.`);
        clearRecordTimer();
      }
      updateControls();
    } while (recordDue && log.recording);
  } finally {
    inFlight = false;
    if (log.recording) armRecording();
  }
}

function updateMeter(id, reading) {
  const article = meters.querySelector(`[data-probe="${cssEscape(id)}"]`);
  if (!article) return;
  article.classList.remove("is-stale", "is-open");
  article.classList.add("is-fresh");
  window.setTimeout(() => article.classList.remove("is-fresh"), 180);
  article.querySelector("[data-value]").textContent = reading.openCircuit
    ? "--.--"
    : formatReading(reading.hotC);
  article.querySelector("[data-mode]").textContent = modeText(article, reading.mode);
  const banner = article.querySelector("[data-banner]");
  if (reading.openCircuit) {
    article.classList.add("is-open");
    banner.hidden = false;
    banner.textContent = "Open circuit";
  } else if (reading.mode === "damaged") {
    banner.hidden = false;
    banner.textContent = "Calibration record is damaged. Showing the raw reading.";
  } else {
    banner.hidden = true;
    banner.textContent = "";
  }
  setFact(article, "cold", `${formatReading(reading.coldC)} °C`);
  setFact(article, "type", String(reading.type));
  setFact(article, "filter", String(reading.filter));
  setFact(article, "resolution", `${reading.resolutionBits}-bit`);
  setFact(article, "product", `0x${reading.product.toString(16).toUpperCase().padStart(2, "0")}`);
}

function markMeterError(id) {
  const article = meters.querySelector(`[data-probe="${cssEscape(id)}"]`);
  if (!article) return;
  article.classList.add("is-stale");
  article.querySelector("[data-mode]").textContent = "no reading";
}

function modeText(article, mode) {
  const simulated = article.classList.contains("is-sim") ? "simulated · " : "";
  if (mode === "calibrated") return `${simulated}calibrated`;
  if (mode === "damaged") return `${simulated}raw`;
  return `${simulated}raw`;
}

function setFact(article, key, text) {
  const node = article.querySelector(`[data-fact="${key}"]`);
  if (node) node.textContent = text;
}

function formatReading(value) {
  return Number.isFinite(value) ? value.toFixed(2) : "—";
}

function rebuildTable() {
  const head = document.querySelector("#sample-head");
  const body = document.querySelector("#sample-body");
  const header = document.createElement("tr");
  const time = document.createElement("th");
  time.textContent = "Time (s)";
  time.scope = "col";
  header.append(time);
  for (const column of log.columns) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.append(seriesLabel(column));
    header.append(cell);
  }
  head.replaceChildren(header);
  body.replaceChildren();
  for (const sample of log.samples) body.append(renderRow(sample));
  stickToBottom();
}

function appendRow(sample) {
  document.querySelector("#sample-body").append(renderRow(sample));
  stickToBottom();
}

function renderRow(sample) {
  const row = document.createElement("tr");
  const time = document.createElement("td");
  time.textContent = formatSampleTime(sample.t);
  row.append(time);
  for (const column of log.columns) {
    const cell = document.createElement("td");
    const value = sample.values[column.id];
    cell.textContent = value == null ? "" : value.toFixed(3);
    if (column.color) cell.style.color = column.color;
    row.append(cell);
  }
  return row;
}

function stickToBottom() {
  const scroller = document.querySelector("#table-scroll");
  scroller.scrollTop = scroller.scrollHeight;
}

function viewEnabled(name) {
  if (name === "table") return document.querySelector("#enable-table").checked;
  if (name === "graph") return document.querySelector("#enable-graph").checked;
  if (name === "logs") return document.querySelector("#enable-logs").checked;
  return true;
}

function applyViewSettings() {
  for (const name of ["table", "graph", "logs"]) {
    const enabled = viewEnabled(name);
    const tab = document.querySelector(`#tab-${name}`);
    tab.disabled = !enabled;
    tab.closest(".nav-item").hidden = !enabled;
  }
  applyConfigureLock();
  if (!viewEnabled(view) || (configLocked && view === "configure")) showView("meter");
}

function applyConfigureLock() {
  const tab = document.querySelector("#tab-configure");
  tab.disabled = configLocked;
  tab.closest(".nav-item").hidden = false;
  for (const input of Object.values(configControls)) {
    if (input === periodInput) continue;
    input.disabled = configLocked;
  }
  document.querySelector("#copy-config").disabled = configLocked;
  document.querySelector("#test-config-link").disabled = configLocked;
  document.querySelector("#load-config").disabled = configLocked;
  configSheetUrl.disabled = configLocked;
}

function updatePeriodLock() {
  periodInput.disabled = intervalLocked;
  periodInput.value = formatSamplePeriod(log.periodMs);
}

function applySettings(parsed) {
  const { settings, present } = parsed;
  configControls.table.checked = settings.tableVisible;
  configControls.graph.checked = settings.graphVisible;
  configControls.logs.checked = settings.logsVisible;
  configControls.details.checked = settings.detailsVisible;
  configControls.calibration.checked = settings.calibrationVisible;
  log.periodMs = normalizeSamplePeriod(settings.readingIntervalS);
  intervalLocked = present.has("readingInterval");
  applyViewSettings();
  applyMeterDetails();
  applyCalibration();
  updatePeriodLock();
  if (log.recording) {
    recordDue = false;
    clearRecordTimer();
    armRecording();
  }
  updateControls();
}

function setConfigStatus(message) {
  configStatus.textContent = message;
}

function clearConfigLabLink() {
  configLabLink.hidden = true;
  configLabUrl.removeAttribute("href");
  configLabUrl.textContent = "Open lab with this configuration";
}

function showConfigLabLink(sheetId) {
  const href = labUrlForSheet(sheetId);
  configLabUrl.href = href;
  configLabUrl.textContent = href;
  configLabLink.hidden = false;
}

async function bootstrapSharedConfig() {
  if (!sheetParam) return;
  const sheetId = extractSheetId(sheetParam);
  configLocked = true;
  applyConfigureLock();
  if (!sheetId) {
    setConfigStatus("The shared configuration link is not a Google Sheet id.");
    setNote("The shared configuration could not be loaded.");
    writeLabLog("error", "Shared configuration link is not a Google Sheet id.");
    return;
  }
  configSheetUrl.value = `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;
  writeLabLog("info", "Loading shared configuration…", sheetId);
  try {
    const parsed = await fetchSheetConfig(sheetId);
    applySettings(parsed);
    setConfigStatus(describeLoadedConfig(parsed, true));
    writeLabLog("info", "Shared configuration loaded.", sheetId);
  } catch (error) {
    setConfigStatus(error?.message || "The shared configuration could not be loaded.");
    setNote("The shared configuration could not be loaded.");
    writeLabLog("error", "Shared configuration failed to load.", error?.message || "");
  }
}

async function fetchSheetConfig(sheetId) {
  const response = await fetch(sheetCsvUrl(sheetId), { credentials: "omit" });
  if (!response.ok) {
    throw new Error("The sheet could not be read. Share it so anyone with the link can view.");
  }
  const text = await response.text();
  if (/accounts\.google\.com|Sign in/i.test(text) && !text.includes("config.version") && !/,/.test(text.split("\n", 1)[0] || "")) {
    throw new Error("The sheet could not be read. Share it so anyone with the link can view.");
  }
  return parseConfig(entriesFromCsv(text));
}

function describeLoadedConfig(parsed, locked) {
  const parts = [];
  if (locked) parts.push("This lab is following the shared sheet.");
  else parts.push("Configuration loaded.");
  parts.push("Share the sheet as Viewer so visitors cannot change it.");
  if (parsed.skipped.length) parts.push(`Skipped invalid keys: ${parsed.skipped.join(", ")}.`);
  return parts.join(" ");
}

async function copyConfig() {
  const settings = readConfig(configControls);
  const plain = configSpreadsheet(settings);
  const html = configSpreadsheetHtml(settings);
  try {
    if (navigator.clipboard?.write && window.ClipboardItem) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([plain], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
    } else {
      await navigator.clipboard.writeText(plain);
    }
    setConfigStatus("");
    clearConfigLabLink();
    acknowledgeCopy(document.querySelector("#copy-config"));
    writeLabLog("info", "Configuration copied to the clipboard.");
  } catch (error) {
    setConfigStatus(error?.message || "Could not copy the configuration.");
    writeLabLog("error", "Configuration copy failed.", error?.message || "");
  }
}

async function testConfigLink() {
  clearConfigLabLink();
  const sheetId = extractSheetId(configSheetUrl.value);
  if (!sheetId) {
    setConfigStatus("Paste a Google Sheet link, or the sheet id.");
    writeLabLog("warn", "Config test needs a Google Sheet link.");
    return;
  }
  setConfigStatus("Checking the sheet…");
  writeLabLog("info", "Testing configuration sheet…", sheetId);
  try {
    await fetchSheetConfig(sheetId);
    setConfigStatus("The sheet is accessible. Share it as Viewer so visitors cannot change it.");
    showConfigLabLink(sheetId);
    writeLabLog("info", "Configuration sheet is accessible.", sheetId);
  } catch (error) {
    setConfigStatus(error?.message || "The sheet could not be read.");
    writeLabLog("error", "Configuration sheet test failed.", error?.message || "");
  }
}

async function loadConfigFromField() {
  if (configLocked) return;
  clearConfigLabLink();
  const sheetId = extractSheetId(configSheetUrl.value);
  if (!sheetId) {
    setConfigStatus("Paste a Google Sheet link, or the sheet id.");
    writeLabLog("warn", "Config load needs a Google Sheet link.");
    return;
  }
  setConfigStatus("Loading configuration…");
  writeLabLog("info", "Loading configuration…", sheetId);
  try {
    const parsed = await fetchSheetConfig(sheetId);
    applySettings(parsed);
    setConfigStatus(describeLoadedConfig(parsed, false));
    showConfigLabLink(sheetId);
    writeLabLog("info", "Configuration loaded.", sheetId);
  } catch (error) {
    setConfigStatus(error?.message || "The configuration could not be loaded.");
    writeLabLog("error", "Configuration load failed.", error?.message || "");
  }
}

function applyMeterDetails() {
  meters.classList.toggle("hide-details", !document.querySelector("#show-meter-details").checked);
}

function applyCalibration() {
  meters.classList.toggle("hide-calibration", !document.querySelector("#show-calibration").checked);
}

function showView(next) {
  if (!viewEnabled(next) || (configLocked && next === "configure")) next = "meter";
  const tab = document.querySelector(`#tab-${next}`);
  globalThis.bootstrap.Tab.getOrCreateInstance(tab).show();
}

function seriesLabel(column) {
  const label = document.createElement("span");
  label.className = "series-label";
  if (column.color) {
    const led = document.createElement("span");
    led.className = "led";
    led.style.color = column.color;
    led.title = column.colorName || "";
    led.setAttribute("aria-hidden", "true");
    label.append(led);
    label.style.color = column.color;
  }
  label.append(document.createTextNode(`${column.label} (°C)`));
  return label;
}

function clearRecording() {
  recordDue = false;
  clearRecordTimer();
  clearLog(log);
  document.querySelector("#copy-status").textContent = "";
  document.querySelector("#sample-head").replaceChildren();
  document.querySelector("#sample-body").replaceChildren();
  chart.sync(log);
  updateGraphEmpty();
  updateControls();
}

function updateGraphEmpty() {
  const hasSamples = log.samples.length > 0 && log.columns.length > 0;
  document.querySelector("#graph-empty").hidden = hasSamples;
  document.querySelector("#table-empty").hidden = hasSamples;
  document.querySelector("#table-scroll").hidden = !hasSamples;
  document.querySelector("#chart").hidden = !hasSamples;
}

function updateEmpty() {
  document.querySelector("#meter-empty").hidden = probes.size > 0;
}

function updateCarouselIndex() {
  const count = meters.children.length;
  if (count === 0) {
    carouselIndex.textContent = "";
    return;
  }
  const page = Math.round(meters.scrollLeft / Math.max(meters.clientWidth, 1)) + 1;
  carouselIndex.textContent = `${Math.min(page, count)} of ${count}`;
}

function scrollMeters(direction) {
  meters.scrollBy({ left: direction * meters.clientWidth, behavior: "smooth" });
}

let copyAck = 0;

function acknowledgeCopy(button) {
  const token = ++copyAck;
  button.classList.add("is-copied");
  window.setTimeout(() => {
    if (token === copyAck) button.classList.remove("is-copied");
  }, 200);
}

async function copyTable() {
  const status = document.querySelector("#copy-status");
  if (log.samples.length === 0) return;
  const plain = spreadsheetTable(log);
  const html = spreadsheetHtml(log);
  try {
    if (navigator.clipboard?.write && window.ClipboardItem) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([plain], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
    } else {
      await navigator.clipboard.writeText(plain);
    }
    status.textContent = "";
    acknowledgeCopy(document.querySelector("#copy-table"));
    writeLabLog("info", `Copied ${log.samples.length} samples.`);
  } catch (error) {
    status.textContent = error?.message || "Could not copy the table.";
    writeLabLog("error", "Sample copy failed.", error?.message || "");
  }
}

function writeLabLog(level, message, detail = null) {
  appendLabLog(labLog, level, message, detail);
}

function noteProbeRecoveries(probe) {
  const current = probe.engine?.recoveries;
  if (current == null) return;
  const seen = probe._seenRecoveries ?? 0;
  if (current <= seen) return;
  const gained = current - seen;
  probe._seenRecoveries = current;
  writeLabLog(
    "warn",
    `${probe.label}: I2C bus recovery ×${gained}.`,
    `total ${current}`,
  );
}

function noteOpenCircuit(probe, reading) {
  const open = Boolean(reading.openCircuit);
  if (probe._openCircuit === open) return;
  const first = probe._openCircuit == null;
  probe._openCircuit = open;
  if (first && !open) return;
  if (open) writeLabLog("warn", `${probe.label}: open circuit detected.`);
  else writeLabLog("info", `${probe.label}: thermocouple circuit closed.`);
}

function renderLabConsole() {
  const fragment = document.createDocumentFragment();
  for (const entry of labLog.entries) {
    const line = document.createElement("span");
    line.className = `lab-console-line is-${entry.level}`;
    line.textContent = formatLabLogLine(entry);
    fragment.append(line);
  }
  labConsole.replaceChildren(fragment);
  stickConsoleToBottom();
}

function stickConsoleToBottom(force = false) {
  if (!force && !consolePinned) return;
  labConsole.scrollTop = labConsole.scrollHeight;
  consolePinned = true;
}

function updateControls() {
  const start = document.querySelector("#start");
  const stop = document.querySelector("#stop");
  const clear = document.querySelector("#clear");
  document.querySelector("#copy-table").disabled = log.samples.length === 0;
  start.disabled = log.recording || log.samples.length >= MAX_SAMPLES;
  stop.disabled = !log.recording;
  clear.disabled = log.samples.length === 0 && !log.recording;
}

function setNote(message) {
  note.textContent = message;
}

function cssEscape(value) {
  return window.CSS?.escape ? window.CSS.escape(value) : value.replace(/"/g, "");
}
