import uPlot from "../vendor/uPlot.esm.js";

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
    const height = Math.max(260, Math.min(440, Math.round(window.innerHeight * 0.5)));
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
            {},
            ...log.columns.map((column) => ({
              label: column.label,
              stroke: column.color || FALLBACK_STROKE,
              width: 2,
              spanGaps: false,
            })),
          ],
          legend: { show: true, live: false },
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
  return [
    log.samples.map((sample) => sample.t),
    ...log.columns.map((column) =>
      log.samples.map((sample) => {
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
