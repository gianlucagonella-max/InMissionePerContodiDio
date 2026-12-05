(() => {
  const ChartLib = window.Chart;
  if (!ChartLib) return;

  if (window.ChartDataLabels) {
    ChartLib.register(window.ChartDataLabels);
  }

  const euroFormatter = new Intl.NumberFormat("it-IT", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  function formatEuro(value) {
    return `${euroFormatter.format(Number(value) || 0)} €`;
  }

  function readJson(elementId) {
    const node = document.getElementById(elementId);
    if (!node) return null;
    try {
      return JSON.parse(node.textContent || "null");
    } catch (_) {
      return null;
    }
  }

  function prefersReducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function animationOption() {
    return prefersReducedMotion() ? false : { duration: 450 };
  }

  const centerTextPlugin = {
    id: "gsvCenterText",
    afterDraw(chart, _args, options) {
      if (chart.config.type !== "doughnut") return;
      const text = options?.text;
      if (!text) return;
      const { ctx, chartArea } = chart;
      if (!chartArea) return;
      const x = (chartArea.left + chartArea.right) / 2;
      const y = (chartArea.top + chartArea.bottom) / 2;
      ctx.save();
      ctx.fillStyle = options.color || "#1a5f73";
      ctx.font = options.font || "600 14px 'Source Sans 3', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, x, y);
      ctx.restore();
    },
  };

  ChartLib.register(centerTextPlugin);

  function renderStack(canvas, payload) {
    if (!canvas || !payload || !payload.hasData) return null;
    return new ChartLib(canvas, {
      type: "bar",
      data: {
        labels: payload.labels,
        datasets: (payload.datasets || []).map((ds) => ({
          label: ds.label,
          data: ds.data,
          backgroundColor: ds.backgroundColor,
          borderWidth: 0,
          borderSkipped: false,
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animationOption(),
        plugins: {
          legend: {
            position: "top",
            align: "start",
            labels: {
              boxWidth: 12,
              boxHeight: 12,
              usePointStyle: true,
              pointStyle: "rectRounded",
              color: "#15252f",
              font: { family: "'Source Sans 3', sans-serif", size: 12 },
            },
          },
          tooltip: {
            callbacks: {
              label(ctx) {
                const label = ctx.dataset.label || "";
                return `${label}: ${formatEuro(ctx.parsed.y)}`;
              },
            },
          },
          datalabels: { display: false },
        },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            ticks: { color: "#3d5563" },
          },
          y: {
            stacked: true,
            beginAtZero: true,
            title: {
              display: true,
              text: "€",
              color: "#3d5563",
            },
            grid: { color: "rgba(201, 216, 210, 0.7)" },
            ticks: {
              color: "#3d5563",
              callback(value) {
                return value;
              },
            },
          },
        },
      },
    });
  }

  function renderDonut(canvas, payload) {
    if (!canvas || !payload || !payload.hasData) return null;
    const slices = payload.slices || [];
    return new ChartLib(canvas, {
      type: "doughnut",
      data: {
        labels: payload.labels,
        datasets: [
          {
            data: payload.values,
            backgroundColor: payload.colors,
            borderColor: "#ffffff",
            borderWidth: 2,
            hoverOffset: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "58%",
        animation: animationOption(),
        plugins: {
          legend: {
            position: "right",
            labels: {
              boxWidth: 12,
              boxHeight: 12,
              usePointStyle: true,
              pointStyle: "rectRounded",
              color: "#15252f",
              font: { family: "'Source Sans 3', sans-serif", size: 12 },
              generateLabels(chart) {
                const data = chart.data;
                if (!data.labels.length) return [];
                return data.labels.map((label, i) => {
                  const slice = slices[i] || {};
                  const value = data.datasets[0].data[i];
                  const percent =
                    slice.percent != null
                      ? slice.percent
                      : Math.round((Number(value) / (payload.totalCents / 100 || 1)) * 1000) /
                        10;
                  return {
                    text: `${label} · ${formatEuro(value)} (${percent}%)`,
                    fillStyle: data.datasets[0].backgroundColor[i],
                    strokeStyle: "#fff",
                    lineWidth: 0,
                    hidden: false,
                    index: i,
                  };
                });
              },
            },
          },
          tooltip: {
            callbacks: {
              label(ctx) {
                const slice = slices[ctx.dataIndex] || {};
                const percent = slice.percent != null ? slice.percent : "";
                return `${ctx.label}: ${formatEuro(ctx.parsed)} (${percent}%)`;
              },
            },
          },
          datalabels: {
            color: "#fff",
            font: { weight: "700", size: 12 },
            formatter(value, ctx) {
              const slice = slices[ctx.dataIndex];
              if (!slice || slice.percent < 8) return "";
              return `${Math.round(slice.percent)}%`;
            },
          },
          gsvCenterText: {
            text: "Quote famiglie",
            color: "#1a5f73",
          },
        },
      },
    });
  }

  function mountAll() {
    const stackPayload = readJson("chart-stack-data");
    const donutPayload = readJson("chart-donut-data");
    const stackCanvas = document.getElementById("chart-stack-canvas");
    const donutCanvas = document.getElementById("chart-donut-canvas");
    if (stackCanvas && stackPayload) renderStack(stackCanvas, stackPayload);
    if (donutCanvas && donutPayload) renderDonut(donutCanvas, donutPayload);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountAll);
  } else {
    mountAll();
  }
})();
