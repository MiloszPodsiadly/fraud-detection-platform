import { useEffect, useRef, useState } from "react";
import type { ECharts, EChartsOption } from "echarts";

export interface OperationsChartPalette {
  ink: string;
  muted: string;
  border: string;
  accent: string;
  low: string;
  medium: string;
  high: string;
  critical: string;
  neutral: string;
  secondaryBlue: string;
}

export type OperationsChartOptionFactory = (palette: OperationsChartPalette) => EChartsOption;

let chartRuntimePromise: Promise<typeof import("echarts/core")> | null = null;

export function OperationsEChart(props: { label: string; optionFactory: OperationsChartOptionFactory }) {
  const { label, optionFactory } = props;
  const [runtimeState, setRuntimeState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const optionFactoryRef = useRef(optionFactory);
  optionFactoryRef.current = optionFactory;

  useEffect(() => {
    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let themeObserver: MutationObserver | null = null;
    const motionPreference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let chart: ECharts | null = null;
    const element = elementRef.current;
    if (!element) return;

    void loadChartRuntime().then((runtime) => {
      if (disposed) return;
      chart = runtime.init(element, undefined, { renderer: "canvas", useDirtyRect: true });
      chartRef.current = chart;
      applyChartOption(chart, optionFactoryRef.current);
      setRuntimeState("ready");
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => chart?.resize({ silent: true }));
        resizeObserver.observe(element);
      } else {
        window.addEventListener("resize", resizeChart);
      }
      if (typeof MutationObserver !== "undefined") {
        themeObserver = new MutationObserver(() => {
          if (chart) applyChartOption(chart, optionFactoryRef.current);
        });
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      }
      motionPreference?.addEventListener?.("change", updateMotionPreference);
    }).catch(() => {
      if (disposed) return;
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      motionPreference?.removeEventListener?.("change", updateMotionPreference);
      window.removeEventListener("resize", resizeChart);
      if (chartRef.current === chart) chartRef.current = null;
      chart?.dispose();
      chart = null;
      setRuntimeState("unavailable");
    });

    function resizeChart() {
      chart?.resize({ silent: true });
    }

    function updateMotionPreference() {
      if (chart) applyChartOption(chart, optionFactoryRef.current);
    }

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      motionPreference?.removeEventListener?.("change", updateMotionPreference);
      window.removeEventListener("resize", resizeChart);
      if (chartRef.current === chart) chartRef.current = null;
      chart?.dispose();
    };
  }, [loadAttempt]);

  useEffect(() => {
    if (chartRef.current) applyChartOption(chartRef.current, optionFactory);
  }, [optionFactory]);

  return (
    <div className="operationsEChartFrame">
      <div
        ref={elementRef}
        className="operationsEChart"
        role={runtimeState === "ready" ? "img" : undefined}
        aria-label={runtimeState === "ready" ? label : undefined}
      />
      {runtimeState !== "ready" && (
        <div className="operationsEChartStatus" role="status" aria-live="polite">
          <span>{runtimeState === "loading"
            ? "Preparing accessible chart…"
            : "Chart renderer unavailable. Use the structured data table below."}</span>
          {runtimeState === "unavailable" && (
            <button
              type="button"
              className="ds-button ds-button-secondary"
              onClick={() => {
                setRuntimeState("loading");
                setLoadAttempt((attempt) => attempt + 1);
              }}
            >
              Retry chart
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function applyChartOption(chart: ECharts, optionFactory: OperationsChartOptionFactory) {
  if (chart.isDisposed()) return;
  chart.setOption(optionFactory(readOperationsChartPalette()), {
    notMerge: false,
    replaceMerge: ["series"],
    lazyUpdate: false
  });
}

function loadChartRuntime(): Promise<typeof import("echarts/core")> {
  if (!chartRuntimePromise) {
    const loading = Promise.all([
      import("echarts/core"),
      import("echarts/charts"),
      import("echarts/components"),
      import("echarts/renderers")
    ]).then(([core, charts, components, renderers]) => {
      core.use([
        charts.LineChart,
        charts.BarChart,
        charts.PieChart,
        components.GridComponent,
        components.LegendComponent,
        components.TooltipComponent,
        components.AriaComponent,
        renderers.CanvasRenderer
      ]);
      return core;
    });
    let retryable: Promise<typeof import("echarts/core")>;
    retryable = loading.catch((error: unknown) => {
      if (chartRuntimePromise === retryable) chartRuntimePromise = null;
      throw error;
    });
    chartRuntimePromise = retryable;
  }
  return chartRuntimePromise;
}

function readOperationsChartPalette(): OperationsChartPalette {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    ink: read("--color-text-primary", "#172332"),
    muted: read("--color-text-muted", "#526274"),
    border: read("--color-border", "#dce3ea"),
    accent: read("--color-accent", "#2459be"),
    low: read("--chart-low", "#3f7b55"),
    medium: read("--chart-medium", "#d9a441"),
    high: read("--chart-high", "#b75f3b"),
    critical: read("--chart-critical", "#b42330"),
    neutral: read("--color-neutral", "#59625e"),
    secondaryBlue: read("--chart-secondary-blue", "#5276e8")
  };
}
