import {
  type CanonicalModel,
  computeModelAverageNormalized,
  type MetricCategory,
  type MetricDefinition,
  type MetricUnit,
  type ThemeMode,
} from "@model-compare/shared";
import * as echarts from "echarts";
import type { EChartsOption } from "echarts";
import { AlertTriangle, BarChart3, Radar, ScatterChart } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getPoolSeriesColor } from "./PoolTray.js";
import { formatCompactScore, formatUsdAmount } from "./ProvenanceTooltip.js";

export const MAX_RADAR_MODELS = 6;

export type PriceMetricKey =
  | "input_price_per_1m"
  | "output_price_per_1m"
  | "blended_price_per_1m";

const CATEGORY_OPTIONS: ReadonlyArray<{
  id: MetricCategory | "all";
  label: string;
}> = [
  { id: "all", label: "All Categories" },
  { id: "coding", label: "Coding & Agentic" },
  { id: "reasoning", label: "Reasoning & Science" },
  { id: "math", label: "Math" },
  { id: "general", label: "Instruction & General" },
  { id: "ops", label: "Cost, Speed & Specs" },
];

const PRICE_OPTIONS: ReadonlyArray<{ key: PriceMetricKey; label: string }> = [
  { key: "input_price_per_1m", label: "Input $/1M" },
  { key: "output_price_per_1m", label: "Output $/1M" },
  { key: "blended_price_per_1m", label: "Blended $/1M (3:1)" },
];

interface ChartPalette {
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  splitLine: string;
  axisLine: string;
  tooltipBg: string;
  tooltipBorder: string;
  paretoColor: string;
}

function getChartPalette(theme: ThemeMode = "dark"): ChartPalette {
  if (theme === "light") {
    return {
      textPrimary: "#0f172a",
      textSecondary: "#475569",
      textMuted: "#64748b",
      splitLine: "rgba(15, 23, 42, 0.1)",
      axisLine: "rgba(15, 23, 42, 0.24)",
      tooltipBg: "#ffffff",
      tooltipBorder: "rgba(15, 23, 42, 0.22)",
      paretoColor: "#059669",
    };
  }
  return {
    textPrimary: "#e6edf3",
    textSecondary: "#9aa7b8",
    textMuted: "#687689",
    splitLine: "rgba(148, 163, 184, 0.14)",
    axisLine: "rgba(148, 163, 184, 0.28)",
    tooltipBg: "#161f2a",
    tooltipBorder: "rgba(148, 163, 184, 0.3)",
    paretoColor: "#10b981",
  };
}

function formatModelLabel(model: CanonicalModel): string {
  return model.variant ? `${model.name} (${model.variant})` : model.name;
}

function getFiniteNumber(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value)
    ? value
    : null;
}

function resolveModelColor(
  model: CanonicalModel,
  fallbackIndex: number,
  colorByModelId?: ReadonlyMap<string, string>,
): string {
  return colorByModelId?.get(model.id) ?? getPoolSeriesColor(fallbackIndex);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatUnitAxisLabel(unit: MetricUnit): string {
  switch (unit) {
    case "%":
      return "Score (%)";
    case "usd_per_1m":
      return "USD per 1M tokens";
    case "tokens":
      return "Tokens";
    case "tok_per_s":
      return "Tokens / sec";
    case "seconds":
      return "Seconds";
    case "elo":
      return "Elo";
    case "index":
      return "Index";
  }
}

export interface GroupedBarOptions {
  category?: MetricCategory | "all";
  metricKeys?: readonly string[];
  normalizedMode?: boolean;
  theme?: ThemeMode;
  colorByModelId?: ReadonlyMap<string, string>;
}

export interface GroupedBarSeriesEntry {
  modelId: string;
  name: string;
  color: string;
  values: Array<number | null>;
}

export interface GroupedBarBuildResult {
  selectedMetrics: MetricDefinition[];
  seriesData: GroupedBarSeriesEntry[];
  hasMixedUnits: boolean;
  echartsOption: EChartsOption;
}

/**
 * Pure builder producing grouped bar chart data and ECharts configuration.
 * Preserves explicit `null` gaps (never zero-filling missing values) while
 * keeping genuine `0` scores intact.
 */
export function buildGroupedBarOption(
  models: readonly CanonicalModel[],
  metrics: readonly MetricDefinition[],
  options: GroupedBarOptions = {},
): GroupedBarBuildResult {
  const category = options.category ?? "all";
  const normalizedMode = options.normalizedMode ?? false;
  const palette = getChartPalette(options.theme);

  let candidates: MetricDefinition[];
  if (options.metricKeys && options.metricKeys.length > 0) {
    const keySet = new Set(options.metricKeys);
    candidates = metrics.filter((metric) => keySet.has(metric.key));
  } else {
    candidates = metrics.filter(
      (metric) => category === "all" || metric.category === category,
    );
  }

  const selectedMetrics = candidates.filter((metric) =>
    models.some((model) => {
      const cell = model.metrics[metric.key];
      return (
        getFiniteNumber(normalizedMode ? cell?.normalized : cell?.value) !==
        null
      );
    }),
  );

  const distinctUnits = new Set(selectedMetrics.map((m) => m.unit));
  const hasMixedUnits = !normalizedMode && distinctUnits.size > 1;
  const yAxisName = normalizedMode
    ? "Normalized (0–100)"
    : distinctUnits.size === 1
      ? formatUnitAxisLabel(selectedMetrics[0]!.unit)
      : "Raw score";

  const seriesData: GroupedBarSeriesEntry[] = models.map((model, index) => {
    const color = resolveModelColor(model, index, options.colorByModelId);
    const values = selectedMetrics.map((metric) => {
      const cell = model.metrics[metric.key];
      return getFiniteNumber(normalizedMode ? cell?.normalized : cell?.value);
    });
    return {
      modelId: model.id,
      name: formatModelLabel(model),
      color,
      values,
    };
  });

  const rotateLabels = selectedMetrics.length > 5 ? 24 : 0;

  const echartsOption: EChartsOption = {
    backgroundColor: "transparent",
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      backgroundColor: palette.tooltipBg,
      borderColor: palette.tooltipBorder,
      textStyle: { color: palette.textPrimary, fontSize: 12 },
      formatter: (rawParams) => {
        const list = Array.isArray(rawParams) ? rawParams : [rawParams];
        const first = list[0];
        const dataIndex =
          typeof first?.dataIndex === "number" ? first.dataIndex : 0;
        const metric = selectedMetrics[dataIndex];
        const title = metric ? escapeHtml(metric.label) : "Metric";

        const lines = seriesData.map((series) => {
          const val = series.values[dataIndex] ?? null;
          const formatted =
            val === null
              ? "N/A"
              : normalizedMode
                ? `${val.toFixed(1)}/100`
                : metric
                  ? formatCompactScore(val, metric.unit)
                  : String(val);
          return `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:3px;">
            <span style="display:inline-flex;align-items:center;gap:6px;">
              <span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:${series.color};"></span>
              <span>${escapeHtml(series.name)}</span>
            </span>
            <strong style="font-variant-numeric:tabular-nums;">${escapeHtml(formatted)}</strong>
          </div>`;
        });
        return `<div style="font-weight:600;margin-bottom:4px;">${title}</div>${lines.join("")}`;
      },
    },
    legend: {
      type: "scroll",
      top: 0,
      textStyle: { color: palette.textSecondary, fontSize: 11 },
    },
    grid: {
      left: 16,
      right: 16,
      top: 40,
      bottom: rotateLabels > 0 ? 48 : 24,
      containLabel: true,
    },
    xAxis: {
      type: "category",
      data: selectedMetrics.map((m) => m.label),
      axisLine: { lineStyle: { color: palette.axisLine } },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
        interval: 0,
        rotate: rotateLabels,
      },
    },
    yAxis: {
      type: "value",
      name: yAxisName,
      nameTextStyle: { color: palette.textMuted, fontSize: 11 },
      ...(normalizedMode ? { min: 0, max: 100 } : {}),
      axisLine: { show: false },
      axisLabel: { color: palette.textSecondary, fontSize: 11 },
      splitLine: { lineStyle: { color: palette.splitLine } },
    },
    series: seriesData.map((series) => ({
      name: series.name,
      type: "bar",
      data: series.values,
      barMaxWidth: 34,
      itemStyle: {
        color: series.color,
        borderRadius: [3, 3, 0, 0],
      },
    })),
  };

  return {
    selectedMetrics,
    seriesData,
    hasMixedUnits,
    echartsOption,
  };
}

export interface RadarOptions {
  theme?: ThemeMode;
  colorByModelId?: ReadonlyMap<string, string>;
}

export interface RadarIndicatorItem {
  name: string;
  min: number;
  max: number;
  metricKey: string;
}

export interface RadarSeriesEntry {
  modelId: string;
  name: string;
  value: Array<number | null>;
  coveredCount: number;
  totalAxes: number;
  missingLabels: string[];
  itemStyle: { color: string };
  lineStyle: { color: string; width: number; type: "solid" | "dashed" };
  areaStyle: { color: string; opacity: number };
}

export interface RadarBuildResult {
  indicators: RadarIndicatorItem[];
  seriesData: RadarSeriesEntry[];
  cappedFromCount: number | null;
  echartsOption: EChartsOption;
}

/**
 * Pure builder producing normalized 0–100 Radar chart axes shared by `>= 2`
 * active models (excluding `ops` metrics), preserving `null` gaps and capping
 * default series to 6 models for legibility.
 */
export function buildRadarOption(
  models: readonly CanonicalModel[],
  metrics: readonly MetricDefinition[],
  selectedModelIds?: readonly string[],
  options: RadarOptions = {},
): RadarBuildResult {
  const palette = getChartPalette(options.theme);

  const candidateModels =
    selectedModelIds !== undefined
      ? (() => {
          const selectedSet = new Set(selectedModelIds);
          return models.filter((model) => selectedSet.has(model.id));
        })()
      : [...models];

  const cappedFromCount =
    candidateModels.length > MAX_RADAR_MODELS ? candidateModels.length : null;
  const activeModels = candidateModels.slice(0, MAX_RADAR_MODELS);

  const poolIndexById = new Map(models.map((m, idx) => [m.id, idx]));

  const capabilityMetrics = metrics.filter((metric) => {
    if (metric.category === "ops") {
      return false;
    }
    let coverage = 0;
    for (const model of activeModels) {
      if (getFiniteNumber(model.metrics[metric.key]?.normalized) !== null) {
        coverage += 1;
      }
    }
    return coverage >= 2;
  });

  const indicators: RadarIndicatorItem[] = capabilityMetrics.map((metric) => ({
    name: metric.label,
    min: 0,
    max: 100,
    metricKey: metric.key,
  }));

  const seriesData: RadarSeriesEntry[] = activeModels.map((model, idx) => {
    const poolIndex = poolIndexById.get(model.id) ?? idx;
    const color = resolveModelColor(model, poolIndex, options.colorByModelId);
    const value = capabilityMetrics.map((metric) =>
      getFiniteNumber(model.metrics[metric.key]?.normalized),
    );
    const missingLabels = capabilityMetrics
      .filter((_, axisIdx) => value[axisIdx] === null)
      .map((metric) => metric.label);

    return {
      modelId: model.id,
      name: formatModelLabel(model),
      value,
      coveredCount: value.length - missingLabels.length,
      totalAxes: value.length,
      missingLabels,
      itemStyle: { color },
      lineStyle: {
        color,
        width: 2,
        type: missingLabels.length > 0 ? "dashed" : "solid",
      },
      areaStyle: { color, opacity: 0.08 },
    };
  });

  const echartsOption: EChartsOption = {
    backgroundColor: "transparent",
    tooltip: {
      trigger: "item",
      backgroundColor: palette.tooltipBg,
      borderColor: palette.tooltipBorder,
      textStyle: { color: palette.textPrimary, fontSize: 12 },
      formatter: (rawParams) => {
        const param = Array.isArray(rawParams) ? rawParams[0] : rawParams;
        const dataIdx =
          typeof param?.dataIndex === "number" ? param.dataIndex : 0;
        const entry = seriesData[dataIdx];
        if (!entry) return "";

        const rows = indicators
          .map((ind, idx) => {
            const v = entry.value[idx] ?? null;
            const formatted = v === null ? "N/A" : `${v.toFixed(1)} / 100`;
            return `<div style="display:flex;justify-content:space-between;gap:14px;margin-top:2px;">
              <span style="color:${palette.textSecondary};">${escapeHtml(ind.name)}</span>
              <strong style="font-variant-numeric:tabular-nums;">${escapeHtml(formatted)}</strong>
            </div>`;
          })
          .join("");

        return `<div style="font-weight:600;margin-bottom:4px;">
          <span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:${entry.itemStyle.color};margin-right:6px;"></span>
          ${escapeHtml(entry.name)} (${entry.coveredCount}/${entry.totalAxes})
        </div>${rows}`;
      },
    },
    legend: {
      type: "scroll",
      bottom: 0,
      textStyle: { color: palette.textSecondary, fontSize: 11 },
    },
    radar:
      indicators.length > 0
        ? {
            center: ["50%", "46%"],
            radius: "64%",
            shape: "polygon",
            splitNumber: 5,
            indicator: indicators.map(({ name, min, max }) => ({
              name,
              min,
              max,
            })),
            axisName: {
              color: palette.textSecondary,
              fontSize: 11,
            },
            axisLine: { lineStyle: { color: palette.axisLine } },
            splitLine: { lineStyle: { color: palette.splitLine } },
            splitArea: { areaStyle: { color: ["transparent"] } },
          }
        : undefined,
    series:
      indicators.length >= 2 && seriesData.length >= 2
        ? [
            {
              type: "radar",
              symbolSize: 5,
              data: seriesData.map((entry) => ({
                name: entry.name,
                value: entry.value,
                itemStyle: entry.itemStyle,
                lineStyle: entry.lineStyle,
                areaStyle: entry.areaStyle,
              })),
            },
          ]
        : [],
  };

  return {
    indicators,
    seriesData,
    cappedFromCount,
    echartsOption,
  };
}

/**
 * Computes the non-dominated Pareto frontier minimizing X (price) and maximizing Y (score).
 * Returned points are ordered by ascending X.
 */
export function computeParetoFrontier<T extends { x: number; y: number }>(
  points: readonly T[],
): T[] {
  const valid = points.filter(
    (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
  );
  if (valid.length === 0) {
    return [];
  }

  const sorted = [...valid].sort((a, b) => a.x - b.x || b.y - a.y);
  const frontier: T[] = [];
  let bestY = Number.NEGATIVE_INFINITY;

  for (const point of sorted) {
    const last = frontier[frontier.length - 1];
    if (
      frontier.length === 0 ||
      point.y > bestY ||
      (point.y === bestY && last !== undefined && point.x === last.x)
    ) {
      frontier.push(point);
      if (point.y > bestY) {
        bestY = point.y;
      }
    }
  }

  return frontier;
}

export interface ScatterOptions {
  priceKey: PriceMetricKey;
  yMetricKey: string;
  logScale: boolean;
  theme?: ThemeMode;
  colorByModelId?: ReadonlyMap<string, string>;
}

export interface ScatterPoint {
  modelId: string;
  modelName: string;
  creator: string;
  variant: string | null;
  x: number;
  y: number;
  color: string;
  coverageLabel: string;
  isPareto: boolean;
}

export interface ScatterBuildResult {
  points: ScatterPoint[];
  paretoFrontier: ScatterPoint[];
  skippedZeroPriceCount: number;
  echartsOption: EChartsOption;
}

function resolveModelPrice(
  model: CanonicalModel,
  priceKey: PriceMetricKey,
): number | null {
  const direct = getFiniteNumber(model.metrics[priceKey]?.value);
  if (direct !== null) {
    return direct;
  }
  if (priceKey === "blended_price_per_1m") {
    const input = getFiniteNumber(model.metrics.input_price_per_1m?.value);
    const output = getFiniteNumber(model.metrics.output_price_per_1m?.value);
    if (input !== null && output !== null) {
      return Math.round((0.75 * input + 0.25 * output) * 1_000_000) / 1_000_000;
    }
  }
  return null;
}

/**
 * Pure builder producing Price-vs-Score scatter points, Pareto frontier line,
 * explicit `$0` exclusion tracking in log mode, and coverage labels.
 */
export function buildScatterOption(
  models: readonly CanonicalModel[],
  metrics: readonly MetricDefinition[],
  options: ScatterOptions,
): ScatterBuildResult {
  const palette = getChartPalette(options.theme);
  const yMetric =
    options.yMetricKey === "avg_normalized"
      ? null
      : (metrics.find((m) => m.key === options.yMetricKey) ?? null);

  let skippedZeroPriceCount = 0;
  const rawPoints: ScatterPoint[] = [];

  models.forEach((model, index) => {
    const price = resolveModelPrice(model, options.priceKey);
    if (price === null) {
      return;
    }

    let yValue: number | null = null;
    let coverageLabel = "";

    if (options.yMetricKey === "avg_normalized") {
      const avg = computeModelAverageNormalized(model, [...metrics]);
      if (avg.value === null || !Number.isFinite(avg.value)) {
        return;
      }
      yValue = avg.value;
      coverageLabel = `${avg.covered}/${avg.total} benchmarks`;
    } else {
      const cellVal = getFiniteNumber(model.metrics[options.yMetricKey]?.value);
      if (cellVal === null) {
        return;
      }
      yValue = cellVal;
      coverageLabel = "1/1 benchmarks";
    }

    if (options.logScale && price <= 0) {
      skippedZeroPriceCount += 1;
      return;
    }

    rawPoints.push({
      modelId: model.id,
      modelName: formatModelLabel(model),
      creator: model.creator,
      variant: model.variant,
      x: price,
      y: yValue,
      color: resolveModelColor(model, index, options.colorByModelId),
      coverageLabel,
      isPareto: false,
    });
  });

  const paretoRaw = computeParetoFrontier(rawPoints);
  const paretoIds = new Set(paretoRaw.map((p) => p.modelId));
  const points = rawPoints.map((pt) => ({
    ...pt,
    isPareto: paretoIds.has(pt.modelId),
  }));
  const paretoFrontier = paretoRaw.map((pt) => ({ ...pt, isPareto: true }));

  const paretoLineCoords: Array<[number, number]> = [];
  for (const pt of paretoFrontier) {
    const prev = paretoLineCoords[paretoLineCoords.length - 1];
    if (!prev || prev[0] !== pt.x || prev[1] !== pt.y) {
      paretoLineCoords.push([pt.x, pt.y]);
    }
  }

  const priceMeta = PRICE_OPTIONS.find((item) => item.key === options.priceKey);
  const xAxisName = `${priceMeta?.label ?? "Price $/1M"}${options.logScale ? " (log)" : ""}`;
  const yAxisName =
    options.yMetricKey === "avg_normalized"
      ? "Avg Normalized (0–100)"
      : yMetric
        ? `${yMetric.label} (${yMetric.unit})`
        : options.yMetricKey;

  const echartsOption: EChartsOption = {
    backgroundColor: "transparent",
    tooltip: {
      trigger: "item",
      backgroundColor: palette.tooltipBg,
      borderColor: palette.tooltipBorder,
      textStyle: { color: palette.textPrimary, fontSize: 12 },
      formatter: (rawParams) => {
        const param = Array.isArray(rawParams) ? rawParams[0] : rawParams;
        const dataIdx =
          typeof param?.dataIndex === "number" ? param.dataIndex : 0;
        const pt = points[dataIdx];
        if (!pt) return "";

        const formattedY =
          options.yMetricKey === "avg_normalized"
            ? `${pt.y.toFixed(1)}/100`
            : yMetric
              ? formatCompactScore(pt.y, yMetric.unit)
              : pt.y.toFixed(1);

        return `<div>
          <div style="display:flex;align-items:center;gap:6px;font-weight:600;">
            <span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:${pt.color};"></span>
            <span>${escapeHtml(pt.modelName)}</span>
          </div>
          <div style="font-size:11px;color:${palette.textSecondary};margin-top:2px;">${escapeHtml(pt.creator)}</div>
          <div style="margin-top:6px;font-variant-numeric:tabular-nums;">
            <div>Price: <strong>${escapeHtml(formatUsdAmount(pt.x))}/1M</strong></div>
            <div>Score: <strong>${escapeHtml(formattedY)}</strong></div>
            <div>Coverage: <strong>${escapeHtml(pt.coverageLabel)}</strong></div>
            ${
              pt.isPareto
                ? `<div style="margin-top:3px;color:${palette.paretoColor};font-weight:600;">Pareto optimal</div>`
                : ""
            }
          </div>
        </div>`;
      },
    },
    grid: {
      left: 18,
      right: 26,
      top: 28,
      bottom: 34,
      containLabel: true,
    },
    xAxis: {
      type: options.logScale ? "log" : "value",
      ...(options.logScale ? { logBase: 10, scale: true } : { min: 0 }),
      name: xAxisName,
      nameLocation: "middle",
      nameGap: 24,
      nameTextStyle: { color: palette.textMuted, fontSize: 11 },
      axisLine: { lineStyle: { color: palette.axisLine } },
      axisLabel: {
        color: palette.textSecondary,
        fontSize: 11,
        formatter: (value: number) => formatUsdAmount(value),
      },
      splitLine: { lineStyle: { color: palette.splitLine } },
    },
    yAxis: {
      type: "value",
      scale: true,
      name: yAxisName,
      nameTextStyle: { color: palette.textMuted, fontSize: 11 },
      axisLine: { show: false },
      axisLabel: { color: palette.textSecondary, fontSize: 11 },
      splitLine: { lineStyle: { color: palette.splitLine } },
    },
    series: [
      ...(paretoLineCoords.length >= 2
        ? [
            {
              name: "Pareto Frontier",
              type: "line" as const,
              data: paretoLineCoords,
              symbol: "none",
              silent: true,
              lineStyle: {
                color: palette.paretoColor,
                width: 2,
                type: "dashed" as const,
              },
            },
          ]
        : []),
      {
        name: "Models",
        type: "scatter",
        symbolSize: 13,
        data: points.map((pt) => ({
          name: pt.modelName,
          value: [pt.x, pt.y],
          itemStyle: {
            color: pt.color,
            borderColor: pt.isPareto ? palette.textPrimary : "transparent",
            borderWidth: pt.isPareto ? 2 : 0,
          },
          label: {
            show: points.length <= 12,
            position: "top",
            formatter: pt.modelName,
            color: palette.textSecondary,
            fontSize: 10,
          },
        })),
      },
    ],
  };

  return {
    points,
    paretoFrontier,
    skippedZeroPriceCount,
    echartsOption,
  };
}

interface EChartBoxProps {
  option: EChartsOption;
  height?: number;
  ariaLabel: string;
}

function EChartBox({ option, height = 340, ariaLabel }: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const initOpts: echarts.EChartsInitOpts = {
      renderer: "svg",
      ...(el.clientWidth === 0 ? { width: 640 } : {}),
      ...(el.clientHeight === 0 ? { height } : {}),
    };
    const instance = echarts.init(el, undefined, initOpts);
    chartRef.current = instance;

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        if (el.clientWidth > 0) {
          instance.resize({
            width: el.clientWidth,
            height: el.clientHeight > 0 ? el.clientHeight : height,
          });
        }
      });
      observer.observe(el);
    }

    return () => {
      observer?.disconnect();
      instance.dispose();
      chartRef.current = null;
    };
  }, [height]);

  useEffect(() => {
    chartRef.current?.setOption(option, { notMerge: true });
  }, [option]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={ariaLabel}
      className="w-full"
      style={{ height: `${height}px` }}
    />
  );
}

export interface ChartsPanelProps {
  models: readonly CanonicalModel[];
  metrics: readonly MetricDefinition[];
  theme?: ThemeMode;
  colorByModelId?: ReadonlyMap<string, string>;
}

/**
 * Multi-chart comparison suite featuring Grouped Bar, Normalized Radar,
 * and Price-vs-Score Scatter plots with Pareto frontier and honest N/A handling.
 */
export function ChartsPanel({
  models,
  metrics,
  theme = "dark",
  colorByModelId,
}: ChartsPanelProps) {
  const [barCategory, setBarCategory] = useState<MetricCategory | "all">("all");
  const [barMetricKey, setBarMetricKey] = useState<string>("__all__");
  const [barNormalized, setBarNormalized] = useState<boolean>(true);

  const [radarSelectedIds, setRadarSelectedIds] = useState<string[]>(() =>
    models.slice(0, MAX_RADAR_MODELS).map((m) => m.id),
  );

  const [scatterPriceKey, setScatterPriceKey] = useState<PriceMetricKey>(
    "input_price_per_1m",
  );
  const [scatterYMetricKey, setScatterYMetricKey] =
    useState<string>("avg_normalized");
  const [scatterLogScale, setScatterLogScale] = useState<boolean>(false);

  // Keep radar model selection synchronized when pool members change
  useEffect(() => {
    const modelIds = new Set(models.map((m) => m.id));
    setRadarSelectedIds((prev) => {
      const retained = prev.filter((id) => modelIds.has(id));
      if (retained.length > 0 && models.length > MAX_RADAR_MODELS) {
        return retained.slice(0, MAX_RADAR_MODELS);
      }
      if (retained.length === 0 || models.length <= MAX_RADAR_MODELS) {
        return models.slice(0, MAX_RADAR_MODELS).map((m) => m.id);
      }
      return retained;
    });
  }, [models]);

  const barCategoryMetrics = useMemo(
    () =>
      metrics.filter(
        (metric) =>
          (barCategory === "all" || metric.category === barCategory) &&
          models.some(
            (model) =>
              getFiniteNumber(
                barNormalized
                  ? model.metrics[metric.key]?.normalized
                  : model.metrics[metric.key]?.value,
              ) !== null,
          ),
      ),
    [barCategory, barNormalized, metrics, models],
  );

  const effectiveBarMetricKey =
    barMetricKey !== "__all__" &&
    barCategoryMetrics.some((m) => m.key === barMetricKey)
      ? barMetricKey
      : "__all__";

  const barBuild = useMemo(
    () =>
      buildGroupedBarOption(models, metrics, {
        category: barCategory,
        metricKeys:
          effectiveBarMetricKey === "__all__"
            ? undefined
            : [effectiveBarMetricKey],
        normalizedMode: barNormalized,
        theme,
        colorByModelId,
      }),
    [
      barCategory,
      barNormalized,
      colorByModelId,
      effectiveBarMetricKey,
      metrics,
      models,
      theme,
    ],
  );

  const radarBuild = useMemo(
    () =>
      buildRadarOption(
        models,
        metrics,
        models.length > MAX_RADAR_MODELS ? radarSelectedIds : undefined,
        { theme, colorByModelId },
      ),
    [colorByModelId, metrics, models, radarSelectedIds, theme],
  );

  const capabilityMetrics = useMemo(
    () => metrics.filter((metric) => metric.category !== "ops"),
    [metrics],
  );

  const effectiveScatterYKey =
    scatterYMetricKey === "avg_normalized" ||
    capabilityMetrics.some((m) => m.key === scatterYMetricKey)
      ? scatterYMetricKey
      : "avg_normalized";

  const scatterBuild = useMemo(
    () =>
      buildScatterOption(models, metrics, {
        priceKey: scatterPriceKey,
        yMetricKey: effectiveScatterYKey,
        logScale: scatterLogScale,
        theme,
        colorByModelId,
      }),
    [
      colorByModelId,
      effectiveScatterYKey,
      metrics,
      models,
      scatterLogScale,
      scatterPriceKey,
      theme,
    ],
  );

  const toggleRadarModel = (modelId: string) => {
    setRadarSelectedIds((prev) => {
      if (prev.includes(modelId)) {
        return prev.filter((id) => id !== modelId);
      }
      if (prev.length >= MAX_RADAR_MODELS) {
        return [...prev.slice(1), modelId];
      }
      return [...prev, modelId];
    });
  };

  if (models.length === 0) {
    return (
      <section
        aria-label="Comparison Charts"
        className="surface-panel rounded-lg px-6 py-12 text-center"
      >
        <p
          className="text-sm font-medium"
          style={{ color: "var(--text-primary)" }}
        >
          No models in comparison pool
        </p>
        <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
          Select models from the catalog sidebar to render benchmark bar, radar,
          and price-vs-score charts.
        </p>
      </section>
    );
  }

  const radarHasGaps = radarBuild.seriesData.some(
    (entry) => entry.missingLabels.length > 0,
  );

  return (
    <section aria-label="Comparison Charts" className="space-y-4">
      {/* 1. Grouped Bar Chart */}
      <div className="surface-panel rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
          <div className="flex items-center gap-2">
            <BarChart3
              className="h-4 w-4"
              style={{ color: "var(--accent-sky)" }}
            />
            <div>
              <h2
                className="text-sm font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                Grouped Benchmark Comparison
              </h2>
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Side-by-side comparison across selected benchmark or category
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Bar chart category"
              value={barCategory}
              onChange={(event) => {
                setBarCategory(event.target.value as MetricCategory | "all");
                setBarMetricKey("__all__");
              }}
              className="h-7 rounded border px-2 text-xs outline-none"
              style={{
                backgroundColor: "var(--bg-input)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-primary)",
              }}
            >
              {CATEGORY_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Bar chart metric"
              value={effectiveBarMetricKey}
              onChange={(event) => setBarMetricKey(event.target.value)}
              className="h-7 max-w-52 rounded border px-2 text-xs outline-none"
              style={{
                backgroundColor: "var(--bg-input)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-primary)",
              }}
            >
              <option value="__all__">All in category</option>
              {barCategoryMetrics.map((metric) => (
                <option key={metric.key} value={metric.key}>
                  {metric.label}
                </option>
              ))}
            </select>

            <div
              role="group"
              aria-label="Bar chart scale"
              className="inline-flex rounded-md border p-0.5"
              style={{
                backgroundColor: "var(--bg-input)",
                borderColor: "var(--border-hairline)",
              }}
            >
              <button
                type="button"
                aria-pressed={!barNormalized}
                onClick={() => setBarNormalized(false)}
                className="rounded px-2 py-0.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: !barNormalized
                    ? "var(--bg-surface-elevated)"
                    : "transparent",
                  color: !barNormalized
                    ? "var(--text-primary)"
                    : "var(--text-muted)",
                }}
              >
                Raw
              </button>
              <button
                type="button"
                aria-pressed={barNormalized}
                onClick={() => setBarNormalized(true)}
                className="rounded px-2 py-0.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: barNormalized
                    ? "var(--accent-sky-soft)"
                    : "transparent",
                  color: barNormalized
                    ? "var(--accent-sky)"
                    : "var(--text-muted)",
                }}
              >
                Normalized (0–100)
              </button>
            </div>
          </div>
        </div>

        {barBuild.hasMixedUnits && (
          <p
            className="mt-2.5 rounded border px-2.5 py-1 text-[11px]"
            style={{
              backgroundColor: "var(--accent-amber-soft)",
              borderColor: "var(--accent-amber)",
              color: "var(--accent-amber)",
            }}
          >
            Selected metrics use mixed raw units — switch to Normalized (0–100)
            or filter to a single metric for comparable bar heights.
          </p>
        )}

        <div className="mt-3">
          {barBuild.selectedMetrics.length === 0 ? (
            <div
              className="flex h-64 items-center justify-center text-xs"
              style={{ color: "var(--text-muted)" }}
            >
              No measured scores available in this category for the current pool.
            </div>
          ) : (
            <EChartBox
              option={barBuild.echartsOption}
              height={340}
              ariaLabel="Grouped benchmark bar chart"
            />
          )}
        </div>
      </div>

      {/* 2. Radar + Price-vs-Score Scatter */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Normalized Radar Chart */}
        <div className="surface-panel flex flex-col rounded-lg p-4">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3">
            <div className="flex items-center gap-2">
              <Radar
                className="h-4 w-4"
                style={{ color: "var(--accent-emerald)" }}
              />
              <div>
                <h2
                  className="text-sm font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  Normalized Capability Radar
                </h2>
                <p
                  className="text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  0–100 scale across capability axes shared by ≥2 active models
                </p>
              </div>
            </div>
          </div>

          {models.length > MAX_RADAR_MODELS && (
            <div className="mt-3 space-y-2">
              <div
                className="flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px]"
                style={{
                  backgroundColor: "var(--accent-amber-soft)",
                  borderColor: "var(--accent-amber)",
                  color: "var(--accent-amber)",
                }}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Showing {radarBuild.seriesData.length} of {models.length} pool
                  models (max {MAX_RADAR_MODELS} for radar legibility). Toggle
                  chips below:
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {models.map((model, index) => {
                  const active = radarSelectedIds.includes(model.id);
                  const color = resolveModelColor(model, index, colorByModelId);
                  return (
                    <button
                      key={model.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleRadarModel(model.id)}
                      className="inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors"
                      style={{
                        backgroundColor: active
                          ? "var(--bg-surface-elevated)"
                          : "transparent",
                        borderColor: active
                          ? "var(--border-strong)"
                          : "var(--border-hairline)",
                        color: active
                          ? "var(--text-primary)"
                          : "var(--text-muted)",
                        opacity: active ? 1 : 0.7,
                      }}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: color }}
                        aria-hidden="true"
                      />
                      <span>{formatModelLabel(model)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {radarHasGaps && radarBuild.indicators.length >= 2 && (
            <p
              className="mt-2 text-[11px]"
              style={{ color: "var(--text-muted)" }}
            >
              Dashed outlines indicate partial benchmark coverage (missing
              scores shown as N/A in tooltips).
            </p>
          )}

          <div className="mt-3 flex-1">
            {radarBuild.seriesData.length < 2 ||
            radarBuild.indicators.length < 2 ? (
              <div
                className="flex h-72 items-center justify-center px-4 text-center text-xs"
                style={{ color: "var(--text-muted)" }}
              >
                {radarBuild.seriesData.length < 2
                  ? "Select at least 2 models to compare on the capability radar."
                  : "Fewer than 2 capability benchmarks are shared by the active models."}
              </div>
            ) : (
              <EChartBox
                option={radarBuild.echartsOption}
                height={360}
                ariaLabel="Normalized capability radar chart"
              />
            )}
          </div>
        </div>

        {/* Price-vs-Score Scatter Plot */}
        <div className="surface-panel flex flex-col rounded-lg p-4">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3">
            <div className="flex items-center gap-2">
              <ScatterChart
                className="h-4 w-4"
                style={{ color: "var(--accent-amber)" }}
              />
              <div>
                <h2
                  className="text-sm font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  Price vs. Score Frontier
                </h2>
                <p
                  className="text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  Cost efficiency and Pareto-optimal frontier
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="Scatter price metric"
                value={scatterPriceKey}
                onChange={(event) =>
                  setScatterPriceKey(event.target.value as PriceMetricKey)
                }
                className="h-7 rounded border px-2 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              >
                {PRICE_OPTIONS.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Scatter score metric"
                value={effectiveScatterYKey}
                onChange={(event) => setScatterYMetricKey(event.target.value)}
                className="h-7 max-w-48 rounded border px-2 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              >
                <option value="avg_normalized">Average Normalized Score</option>
                {capabilityMetrics.map((metric) => (
                  <option key={metric.key} value={metric.key}>
                    {metric.label}
                  </option>
                ))}
              </select>

              <div
                role="group"
                aria-label="Price axis scale"
                className="inline-flex rounded-md border p-0.5"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                }}
              >
                <button
                  type="button"
                  aria-pressed={!scatterLogScale}
                  onClick={() => setScatterLogScale(false)}
                  className="rounded px-2 py-0.5 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: !scatterLogScale
                      ? "var(--bg-surface-elevated)"
                      : "transparent",
                    color: !scatterLogScale
                      ? "var(--text-primary)"
                      : "var(--text-muted)",
                  }}
                >
                  Linear
                </button>
                <button
                  type="button"
                  aria-pressed={scatterLogScale}
                  onClick={() => setScatterLogScale(true)}
                  className="rounded px-2 py-0.5 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: scatterLogScale
                      ? "var(--accent-sky-soft)"
                      : "transparent",
                    color: scatterLogScale
                      ? "var(--accent-sky)"
                      : "var(--text-muted)",
                  }}
                >
                  Log
                </button>
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {scatterBuild.skippedZeroPriceCount > 0 && (
              <span
                className="mono-tabular inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: "var(--accent-amber-soft)",
                  borderColor: "var(--accent-amber)",
                  color: "var(--accent-amber)",
                }}
              >
                {scatterBuild.skippedZeroPriceCount} $0{" "}
                {scatterBuild.skippedZeroPriceCount === 1 ? "model" : "models"}{" "}
                excluded in log scale
              </span>
            )}

            {scatterBuild.paretoFrontier.length > 0 && (
              <span
                className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px]"
                style={{
                  backgroundColor: "var(--accent-emerald-soft)",
                  borderColor: "var(--accent-emerald)",
                  color: "var(--accent-emerald)",
                }}
              >
                Pareto frontier:{" "}
                {scatterBuild.paretoFrontier
                  .map((pt) => pt.modelName)
                  .join(" → ")}
              </span>
            )}
          </div>

          <div className="mt-3 flex-1">
            {scatterBuild.points.length === 0 ? (
              <div
                className="flex h-72 items-center justify-center px-4 text-center text-xs"
                style={{ color: "var(--text-muted)" }}
              >
                No pool models have both the selected price and benchmark score
                {scatterBuild.skippedZeroPriceCount > 0
                  ? " (switch to Linear scale to view $0 models)."
                  : "."}
              </div>
            ) : (
              <EChartBox
                option={scatterBuild.echartsOption}
                height={360}
                ariaLabel="Price versus score scatter plot"
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
