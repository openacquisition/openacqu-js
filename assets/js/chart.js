import uPlot from "../vendor/uPlot.esm.js";

const STROKES = ["#0c5c5c", "#b45309", "#1d4e89", "#7a2f4b", "#3f6212", "#6d28d9"];

export function createChart(container) {
  let plot = null;
  let signature = "";

  function sync(log) {
    if (log.samples.length === 0 || log.columns.length === 0) {
      destroy();
      return;
    }
    const next = log.columns.map((column) => column.id).join("|");
    const width = Math.max(280, container.clientWidth);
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
            ...log.columns.map((column, index) => ({
              label: column.label,
              stroke: STROKES[index % STROKES.length],
              width: 2,
              spanGaps: false,
            })),
          ],
          legend: { show: true },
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
    stroke: "#655e54",
    grid: { stroke: "#e4ddd2", width: 1 },
    ticks: { stroke: "#e4ddd2", width: 1 },
  };
}
