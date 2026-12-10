import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OperationsEChart } from "./OperationsEChart.js";
import type { OperationsChartPalette } from "./OperationsEChart.js";

const echarts = vi.hoisted(() => ({
  init: vi.fn(),
  use: vi.fn(),
  lineChart: {},
  barChart: {},
  pieChart: {},
  grid: {},
  legend: {},
  tooltip: {},
  aria: {},
  canvas: {},
  setOption: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
  isDisposed: vi.fn()
}));

vi.mock("echarts/core", () => ({ init: echarts.init, use: echarts.use }));
vi.mock("echarts/charts", () => ({
  LineChart: echarts.lineChart,
  BarChart: echarts.barChart,
  PieChart: echarts.pieChart
}));
vi.mock("echarts/components", () => ({
  GridComponent: echarts.grid,
  LegendComponent: echarts.legend,
  TooltipComponent: echarts.tooltip,
  AriaComponent: echarts.aria
}));
vi.mock("echarts/renderers", () => ({ CanvasRenderer: echarts.canvas }));

const mutationObservers: FakeMutationObserver[] = [];
const resizeObservers: FakeResizeObserver[] = [];

class FakeMutationObserver {
  private readonly callback: MutationCallback;
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();

  constructor(callback: MutationCallback) {
    this.callback = callback;
    mutationObservers.push(this);
  }

  trigger() {
    this.callback([], this as unknown as MutationObserver);
  }
}

class FakeResizeObserver {
  private readonly callback: ResizeObserverCallback;
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    resizeObservers.push(this);
  }

  trigger() {
    this.callback([], this as unknown as ResizeObserver);
  }
}

describe("OperationsEChart lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mutationObservers.length = 0;
    resizeObservers.length = 0;
    echarts.isDisposed.mockReturnValue(false);
    echarts.init.mockReturnValue({
      isDisposed: echarts.isDisposed,
      setOption: echarts.setOption,
      resize: echarts.resize,
      dispose: echarts.dispose
    });
    vi.stubGlobal("MutationObserver", FakeMutationObserver);
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.style.removeProperty("--color-accent");
    delete document.documentElement.dataset.theme;
  });

  it("keeps one chart instance, refreshes options on data and theme changes, then disposes observers", async () => {
    const firstFactory = vi.fn((palette: OperationsChartPalette) => ({ color: [palette.accent] }));
    const nextFactory = vi.fn((palette: OperationsChartPalette) => ({ color: [palette.high] }));
    const { container, rerender, unmount } = render(<OperationsEChart label="Risk series" optionFactory={firstFactory} />);
    const chartElement = container.querySelector(".operationsEChart");

    await waitFor(() => expect(echarts.init).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mutationObservers.some((observer) =>
      observer.disconnect.mock.calls.length === 0 && observer.observe.mock.calls.some(([target, options]) =>
        target === document.documentElement && (options as MutationObserverInit | undefined)?.attributeFilter?.includes("data-theme")
      )
    )).toBe(true));
    await waitFor(() => expect(resizeObservers.some((observer) =>
      observer.disconnect.mock.calls.length === 0 && observer.observe.mock.calls.some(([target]) => target === chartElement)
    )).toBe(true));
    expect(echarts.use).toHaveBeenCalledWith([
      echarts.lineChart, echarts.barChart, echarts.pieChart, echarts.grid,
      echarts.legend, echarts.tooltip, echarts.aria, echarts.canvas
    ]);
    expect(echarts.setOption).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("img", { name: "Risk series" })).toBeInTheDocument();

    rerender(<OperationsEChart label="Risk series" optionFactory={nextFactory} />);
    await waitFor(() => expect(echarts.setOption).toHaveBeenCalledTimes(2));
    expect(echarts.init).toHaveBeenCalledTimes(1);

    document.documentElement.dataset.theme = "dark";
    document.documentElement.style.setProperty("--color-accent", "rgb(10, 20, 30)");
    const themeObserver = mutationObservers.find((observer) => observer.disconnect.mock.calls.length === 0
      && observer.observe.mock.calls.some(([target, options]) =>
        target === document.documentElement && (options as MutationObserverInit | undefined)?.attributeFilter?.includes("data-theme")
      ));
    act(() => themeObserver?.trigger());
    await waitFor(() => expect(echarts.setOption).toHaveBeenCalledTimes(3));
    expect(nextFactory).toHaveBeenLastCalledWith(expect.objectContaining({ accent: "rgb(10, 20, 30)" }));

    const resizeObserver = resizeObservers.find((observer) => observer.disconnect.mock.calls.length === 0
      && observer.observe.mock.calls.some(([target]) => target === chartElement));
    act(() => resizeObserver?.trigger());
    expect(echarts.resize).toHaveBeenCalledWith({ silent: true });

    unmount();
    expect(echarts.dispose).toHaveBeenCalledTimes(1);
    expect(themeObserver?.disconnect).toHaveBeenCalledTimes(1);
    expect(resizeObserver?.disconnect).toHaveBeenCalledTimes(1);
  });

  it("shows a usable fallback when chart initialization fails", async () => {
    echarts.init.mockImplementation(() => { throw new Error("renderer unavailable"); });

    render(<OperationsEChart label="Risk series" optionFactory={() => ({ series: [] })} />);

    expect(await screen.findByText("Chart renderer unavailable. Use the structured data table below.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("keeps React status content outside the DOM owned by ECharts", async () => {
    echarts.init.mockImplementation((element: HTMLElement) => {
      element.replaceChildren();
      return {
        isDisposed: echarts.isDisposed,
        setOption: echarts.setOption,
        resize: echarts.resize,
        dispose: echarts.dispose
      };
    });

    const { container } = render(<OperationsEChart label="Risk series" optionFactory={() => ({ series: [] })} />);
    const mount = container.querySelector(".operationsEChart");

    expect(screen.getByRole("status")).toHaveTextContent("Preparing accessible chart");
    await waitFor(() => expect(screen.getByRole("img", { name: "Risk series" })).toBeInTheDocument());
    expect(mount).toBeEmptyDOMElement();
  });
});
