import uPlot from "../vendor/uPlot.esm.js";
import { formatSampleTime, withTimeGaps } from "./log.js";

const FALLBACK_STROKE = "#d5dbe3";

export function createChart(container) {
  let plot = null;
  let signature = "";

  function sync(log) {
    if (log.samples.length === 0 || log.columns.length === 0) {
      destroy();
      return;
    }
    const next = log.columns.map((column) => `${column.id}:${column.color ?? ""}`).join("|");
    const style = getComputedStyle(container);
    const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const width = Math.max(280, container.clientWidth - pad);
    const room = window.innerHeight - container.getBoundingClientRect().top - 88;
    const height = Math.max(220, Math.min(420, Math.round(room)));
    if (!plot || next !== signature) {
      destroy();
      signature = next;
      plot = new uPlot(
        {
          width,
          height,
          scales: { x: { time: false } },
          axes: [
            axis("Time (s)"),
            axis("Temperature (°C)"),
          ],
          series: [
            {
              label: "Time (s)",
              value: (_plot, raw) => (raw == null ? "—" : formatSampleTime(raw)),
            },
            ...log.columns.map((column) => ({
              label: column.label,
              stroke: column.color || FALLBACK_STROKE,
              width: 2,
              spanGaps: false,
              value: (_plot, raw) => (raw == null ? "—" : Number(raw).toFixed(2)),
            })),
          ],
          legend: { show: true, live: true },
          cursor: { drag: { x: false, y: false } },
        },
        toData(log),
        container,
      );
      return;
    }
    plot.setSize({ width, height });
    plot.setData(toData(log));
  }

  function destroy() {
    plot?.destroy();
    plot = null;
    signature = "";
  }

  return { sync, destroy };
}

function toData(log) {
  const series = withTimeGaps(log.samples);
  return [
    series.times,
    ...log.columns.map((column) =>
      series.rows.map((sample) => {
        if (sample == null) return null;
        const value = sample.values[column.id];
        return value == null ? null : value;
      }),
    ),
  ];
}

function axis(label) {
  return {
    label,
    stroke: "#d5dbe3",
    grid: { stroke: "#2c343e", width: 1 },
    ticks: { stroke: "#3a424c", width: 1 },
  };
}
