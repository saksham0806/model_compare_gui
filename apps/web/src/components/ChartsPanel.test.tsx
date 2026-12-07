import type {
  CanonicalModel,
  MetricDefinition,
  PublicSettings,
  SyncSourceStatus,
} from "@model-compare/shared";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as echarts from "echarts";
import { describe, expect, it, vi } from "vitest";
import {
  buildGroupedBarOption,
  buildRadarOption,
  buildScatterOption,
  ChartsPanel,
  computeParetoFrontier,
} from "./ChartsPanel.js";
import { getPoolSeriesColor } from "./PoolTray.js";
import { SourcesSettingsDrawer } from "./SourcesSettingsDrawer.js";

function makeModel(
  id: string,
  name: string,
  metrics: CanonicalModel["metrics"],
  overrides: Partial<CanonicalModel> = {},
): CanonicalModel {
  return {
    id,
    familyId: id,
    name,
    creator: "TestLab",
    variant: null,
    isOpenWeights: false,
    isCustom: false,
    metrics,
    ...overrides,
  };
}

function makeCell(value: number, normalized: number) {
  return {
    value,
    normalized,
    isInherited: false,
    isOverridden: false,
    observations: [],
  };
}

describe("ChartsPanel builders", () => {
  it("excludes axes with <2 models and ops metrics, and preserves null gaps in Radar", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "gpqa",
        label: "GPQA",
        category: "reasoning",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "rare",
        label: "Rare",
        category: "math",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "input_price_per_1m",
        label: "Input $",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
    ];
    const models: CanonicalModel[] = [
      makeModel("m1", "M1", {
        swe: makeCell(70, 70),
        gpqa: makeCell(80, 80),
        rare: makeCell(90, 90),
        input_price_per_1m: makeCell(5, 60),
      }),
      makeModel(
        "m2",
        "M2",
        {
          swe: makeCell(75, 75),
          input_price_per_1m: makeCell(2, 85),
        },
        { creator: "B", isOpenWeights: true },
      ),
      makeModel(
        "m3",
        "M3",
        {
          gpqa: makeCell(65, 65),
          input_price_per_1m: makeCell(1, 95),
        },
        { creator: "C" },
      ),
    ];

    const radar = buildRadarOption(models, metrics);
    expect(radar.indicators.map((i) => i.name)).toEqual(["SWE", "GPQA"]);
    expect(radar.seriesData[0]?.value).toEqual([70, 80]);
    expect(radar.seriesData[1]?.value).toEqual([75, null]);
    expect(radar.seriesData[2]?.value).toEqual([null, 65]);
    expect(radar.cappedFromCount).toBeNull();
  });

  it("caps default radar series to 6 models when pool exceeds 6 and supports explicit model selection", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "gpqa",
        label: "GPQA",
        category: "reasoning",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];
    const models = Array.from({ length: 8 }, (_, idx) =>
      makeModel(`m${idx + 1}`, `Model ${idx + 1}`, {
        swe: makeCell(60 + idx, 60 + idx),
        gpqa: makeCell(55 + idx, 55 + idx),
      }),
    );

    const capped = buildRadarOption(models, metrics);
    expect(capped.cappedFromCount).toBe(8);
    expect(capped.seriesData).toHaveLength(6);
    expect(capped.seriesData.map((s) => s.modelId)).toEqual([
      "m1",
      "m2",
      "m3",
      "m4",
      "m5",
      "m6",
    ]);

    const customSelected = buildRadarOption(models, metrics, ["m2", "m7", "m8"]);
    expect(customSelected.cappedFromCount).toBeNull();
    expect(customSelected.seriesData.map((s) => s.modelId)).toEqual([
      "m2",
      "m7",
      "m8",
    ]);
  });

  it("builds grouped bar chart series with raw/normalized toggles, null gaps, and zero values", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "aa_index",
        label: "AA Index",
        category: "general",
        unit: "index",
        higherIsBetter: true,
        scaleMax: null,
      },
      {
        key: "input_price_per_1m",
        label: "Input $",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
    ];
    const models: CanonicalModel[] = [
      makeModel("m1", "Alpha", {
        swe: makeCell(72, 72),
        aa_index: makeCell(64, 80),
        input_price_per_1m: makeCell(0, 100),
      }),
      makeModel("m2", "Beta", {
        swe: makeCell(81, 81),
      }),
    ];

    const rawCoding = buildGroupedBarOption(models, metrics, {
      category: "coding",
      normalizedMode: false,
    });
    expect(rawCoding.selectedMetrics.map((m) => m.key)).toEqual(["swe"]);
    expect(rawCoding.seriesData[0]).toMatchObject({
      modelId: "m1",
      color: getPoolSeriesColor(0),
      values: [72],
    });
    expect(rawCoding.seriesData[1]).toMatchObject({
      modelId: "m2",
      color: getPoolSeriesColor(1),
      values: [81],
    });

    const normAll = buildGroupedBarOption(models, metrics, {
      category: "all",
      normalizedMode: true,
    });
    expect(normAll.selectedMetrics.map((m) => m.key)).toEqual([
      "swe",
      "aa_index",
      "input_price_per_1m",
    ]);
    expect(normAll.seriesData[0]?.values).toEqual([72, 80, 100]);
    expect(normAll.seriesData[1]?.values).toEqual([81, null, null]);

    const rawOpsZero = buildGroupedBarOption(models, metrics, {
      category: "ops",
      normalizedMode: false,
    });
    expect(rawOpsZero.seriesData[0]?.values).toEqual([0]);
    expect(rawOpsZero.seriesData[1]?.values).toEqual([null]);
  });

  it("omits $0 models in log scatter mode without NaN and reports coverage labels", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "input_price_per_1m",
        label: "Input $",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
    ];
    const models: CanonicalModel[] = [
      makeModel(
        "free",
        "Free",
        {
          swe: makeCell(70, 70),
          input_price_per_1m: makeCell(0, 100),
        },
        { creator: "A", isOpenWeights: true },
      ),
      makeModel(
        "paid",
        "Paid",
        {
          swe: makeCell(80, 80),
          input_price_per_1m: makeCell(2.5, 50),
        },
        { creator: "B" },
      ),
    ];

    const scatter = buildScatterOption(models, metrics, {
      priceKey: "input_price_per_1m",
      yMetricKey: "avg_normalized",
      logScale: true,
    });
    expect(scatter.skippedZeroPriceCount).toBe(1);
    expect(scatter.points).toHaveLength(1);
    expect(scatter.points[0]?.modelId).toBe("paid");
    expect(scatter.points[0]?.coverageLabel).toBe("1/1 benchmarks");
    expect(Number.isFinite(scatter.points[0]?.x)).toBe(true);
    expect(Number.isFinite(scatter.points[0]?.y)).toBe(true);

    const linearScatter = buildScatterOption(models, metrics, {
      priceKey: "input_price_per_1m",
      yMetricKey: "avg_normalized",
      logScale: false,
    });
    expect(linearScatter.skippedZeroPriceCount).toBe(0);
    expect(linearScatter.points).toHaveLength(2);
  });

  it("computes the Pareto frontier minimizing price and maximizing score", () => {
    const frontier = computeParetoFrontier([
      { modelId: "cheap-ok", x: 1, y: 70 },
      { modelId: "worse-same-price", x: 1, y: 65 },
      { modelId: "dominated-costly", x: 2, y: 70 },
      { modelId: "mid-frontier", x: 3, y: 82 },
      { modelId: "dominated-mid", x: 4, y: 80 },
      { modelId: "top-frontier", x: 10, y: 91 },
    ]);

    expect(frontier.map((p) => p.modelId)).toEqual([
      "cheap-ok",
      "mid-frontier",
      "top-frontier",
    ]);
  });

  it("renders log-scale zero-price exclusion pill and radar >6 model toggle controls in ChartsPanel", () => {
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null);
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "gpqa",
        label: "GPQA",
        category: "reasoning",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "input_price_per_1m",
        label: "Input $",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
    ];
    const models = Array.from({ length: 7 }, (_, idx) =>
      makeModel(`m${idx + 1}`, `Model ${idx + 1}`, {
        swe: makeCell(60 + idx, 60 + idx),
        gpqa: makeCell(55 + idx, 55 + idx),
        input_price_per_1m: makeCell(idx === 0 ? 0 : idx * 1.5, 90 - idx * 5),
      }),
    );

    render(<ChartsPanel models={models} metrics={metrics} theme="dark" />);

    expect(screen.getByText(/Showing 6 of 7 pool models/i)).toBeTruthy();

    // Switch scatter axis to log scale and verify $0 exclusion notice pill appears
    fireEvent.click(screen.getByRole("button", { name: /^Log$/i }));
    expect(screen.getByText(/1 \$0 model excluded in log scale/i)).toBeTruthy();

    // Toggle radar chip off and verify chip count updates
    const m1Chip = screen.getByRole("button", { name: /Model 1/i });
    expect(m1Chip.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(m1Chip);
    expect(m1Chip.getAttribute("aria-pressed")).toBe("false");
    getContextSpy.mockRestore();
  });

  it("resizes SVG chart containers dynamically when ResizeObserver fires without freezing initial width", () => {
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null);

    let mockWidth = 720;
    const mockHeight = 340;
    const widthDescriptor = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "clientWidth",
    );
    const heightDescriptor = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "clientHeight",
    );
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => mockWidth,
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get: () => mockHeight,
    });

    const originalResizeObserver = globalThis.ResizeObserver;
    const observerCallbacks = new Map<Element, ResizeObserverCallback>();
    class MockResizeObserver {
      private readonly cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        observerCallbacks.set(target, this.cb);
      }
      unobserve(target: Element) {
        observerCallbacks.delete(target);
      }
      disconnect() {
        observerCallbacks.clear();
      }
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    try {
      const metrics: MetricDefinition[] = [
        {
          key: "swe",
          label: "SWE",
          category: "coding",
          unit: "%",
          higherIsBetter: true,
          scaleMax: 100,
        },
        {
          key: "gpqa",
          label: "GPQA",
          category: "reasoning",
          unit: "%",
          higherIsBetter: true,
          scaleMax: 100,
        },
      ];
      const models: CanonicalModel[] = [
        makeModel("m1", "M1", {
          swe: makeCell(70, 70),
          gpqa: makeCell(80, 80),
        }),
        makeModel("m2", "M2", {
          swe: makeCell(75, 75),
          gpqa: makeCell(78, 78),
        }),
      ];

      render(<ChartsPanel models={models} metrics={metrics} theme="dark" />);

      const barChartEl = screen.getByRole("img", {
        name: /Grouped benchmark bar chart/i,
      });
      const chart = echarts.getInstanceByDom(barChartEl);
      expect(chart).toBeTruthy();
      expect(chart!.getWidth()).toBe(720);

      // Verify initial echarts.init did not freeze opts.width when clientWidth > 0
      mockWidth = 860;
      chart!.resize();
      expect(chart!.getWidth()).toBe(860);

      const resizeSpy = vi.spyOn(chart!, "resize");

      // Simulate sidebar collapse expanding container width to 1040px
      mockWidth = 1040;
      const callback = observerCallbacks.get(barChartEl);
      expect(callback).toBeTruthy();
      callback!([], {} as ResizeObserver);

      expect(resizeSpy).toHaveBeenCalledWith({
        width: 1040,
        height: 340,
      });
      expect(chart!.getWidth()).toBe(1040);
      expect(barChartEl.querySelector("svg")?.getAttribute("width")).toBe(
        "1040",
      );
    } finally {
      if (widthDescriptor) {
        Object.defineProperty(
          HTMLElement.prototype,
          "clientWidth",
          widthDescriptor,
        );
      } else {
        delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      }
      if (heightDescriptor) {
        Object.defineProperty(
          HTMLElement.prototype,
          "clientHeight",
          heightDescriptor,
        );
      } else {
        delete (HTMLElement.prototype as { clientHeight?: number })
          .clientHeight;
      }
      vi.stubGlobal("ResizeObserver", originalResizeObserver);
      getContextSpy.mockRestore();
    }
  });
});

describe("SourcesSettingsDrawer", () => {
  it("renders masked AA key state, attribution links, and Retry action in SourcesSettingsDrawer", async () => {
    const onRetrySource = vi.fn();
    const onSaveSettings = vi.fn().mockResolvedValue({
      hasAaApiKey: true,
      aaApiKeyMasked: "aa_n...9999",
      theme: "dark",
      defaultShowSparse: false,
    } satisfies PublicSettings);

    const sources: SyncSourceStatus[] = [
      {
        id: "epoch_ai",
        label: "Epoch AI",
        state: "error",
        error: "Timeout",
        modelCount: 0,
        benchmarkCount: 0,
        attributionUrl: "https://epoch.ai",
      },
    ];
    const settings: PublicSettings = {
      hasAaApiKey: true,
      aaApiKeyMasked: "aa_s...5678",
      theme: "dark",
      defaultShowSparse: false,
    };

    render(
      <SourcesSettingsDrawer
        open={true}
        sources={sources}
        settings={settings}
        onClose={vi.fn()}
        onRetrySource={onRetrySource}
        onSaveSettings={onSaveSettings}
      />,
    );

    expect(screen.getByText(/aa_s\.\.\.5678/)).toBeTruthy();
    expect(screen.getByText(/CC-BY/)).toBeTruthy();
    expect(screen.getByText(/Timeout/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /epoch\.ai/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(onRetrySource).toHaveBeenCalledWith("epoch_ai");

    fireEvent.change(screen.getByLabelText(/Artificial Analysis API Key/i), {
      target: { value: "aa_new_secret_9999" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Key/i }));

    await waitFor(() => {
      expect(onSaveSettings).toHaveBeenCalledWith({
        aaApiKey: "aa_new_secret_9999",
      });
    });

    fireEvent.click(screen.getByRole("button", { name: /Clear Key/i }));
    await waitFor(() => {
      expect(onSaveSettings).toHaveBeenCalledWith({ aaApiKey: "" });
    });
  });
});
