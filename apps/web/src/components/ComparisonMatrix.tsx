import type {
  CanonicalModel,
  MetricCategory,
  MetricCell,
  MetricDefinition,
  MetricUnit,
} from "@model-compare/shared";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Layers,
  Pencil,
  Search,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getPoolSeriesColor } from "./PoolTray.js";
import {
  formatCompactScore,
  formatMetricUnitLabel,
  formatUsdAmount,
  ProvenanceTooltip,
} from "./ProvenanceTooltip.js";

export interface ComparisonMatrixProps {
  models: readonly CanonicalModel[];
  metrics: readonly MetricDefinition[];
  baselineModelId: string | null;
  showSparse: boolean;
  normalizedMode: boolean;
  unavailableModelIds?: readonly string[];
  colorByModelId?: ReadonlyMap<string, string>;
  onToggleSparse?: (show: boolean) => void;
  onToggleNormalized?: (normalized: boolean) => void;
  onRemoveModel?: (modelId: string) => void;
  onPatchScore: (modelId: string, metricKey: string) => void;
}

type CategoryFilter = "all" | MetricCategory;
type SectionId = "core" | MetricCategory;

const CATEGORY_FILTERS: ReadonlyArray<{ id: CategoryFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "coding", label: "Coding & Agentic" },
  { id: "reasoning", label: "Reasoning & Science" },
  { id: "math", label: "Math" },
  { id: "general", label: "Instruction & General" },
  { id: "ops", label: "Cost, Speed & Specs" },
];

const CATEGORY_SECTION_LABELS: Record<MetricCategory, string> = {
  coding: "Coding & Agentic",
  reasoning: "Reasoning & Science",
  math: "Math",
  general: "Instruction & General",
  ops: "Cost, Speed & Specs",
};

const CATEGORY_SHORT_LABELS: Record<MetricCategory, string> = {
  coding: "Coding",
  reasoning: "Reasoning",
  math: "Math",
  general: "General",
  ops: "Ops",
};

const CATEGORY_ORDER: readonly MetricCategory[] = [
  "coding",
  "reasoning",
  "math",
  "general",
  "ops",
];

function hasFiniteScore(
  cell: MetricCell | undefined,
): cell is MetricCell & { value: number } {
  return cell !== undefined && cell.value !== null && Number.isFinite(cell.value);
}

function hasFiniteNormalized(
  cell: MetricCell | undefined,
): cell is MetricCell & { normalized: number } {
  return (
    cell !== undefined &&
    cell.normalized !== null &&
    Number.isFinite(cell.normalized)
  );
}

function getDisplayValue(
  cell: MetricCell | undefined,
  normalizedMode: boolean,
): number | null {
  if (normalizedMode) {
    return hasFiniteNormalized(cell) ? cell.normalized : null;
  }
  return hasFiniteScore(cell) ? cell.value : null;
}

function computeCoreMetricKeys(
  metrics: readonly MetricDefinition[],
  coverageByKey: ReadonlyMap<string, number>,
  modelCount: number,
): Set<string> {
  if (modelCount < 2) {
    return new Set();
  }

  let maxCapCoverage = 0;
  const capabilityMetrics = metrics.filter((metric) => metric.category !== "ops");
  for (const metric of capabilityMetrics) {
    const coverage = coverageByKey.get(metric.key) ?? 0;
    if (coverage > maxCapCoverage) {
      maxCapCoverage = coverage;
    }
  }

  if (maxCapCoverage < 2) {
    return new Set();
  }

  const topTier = capabilityMetrics.filter(
    (metric) => (coverageByKey.get(metric.key) ?? 0) === maxCapCoverage,
  );
  if (topTier.length >= 2 || maxCapCoverage < 3) {
    return new Set(topTier.map((metric) => metric.key));
  }

  return new Set(
    capabilityMetrics
      .filter((metric) => (coverageByKey.get(metric.key) ?? 0) >= maxCapCoverage - 1)
      .map((metric) => metric.key),
  );
}

function computeRowWinnerIds(
  metric: MetricDefinition,
  models: readonly CanonicalModel[],
  normalizedMode: boolean,
): Set<string> {
  const entries: Array<{ modelId: string; value: number }> = [];
  for (const model of models) {
    const val = getDisplayValue(model.metrics[metric.key], normalizedMode);
    if (val !== null) {
      entries.push({ modelId: model.id, value: val });
    }
  }

  if (entries.length < 2) {
    return new Set();
  }

  let minVal = entries[0]!.value;
  let maxVal = entries[0]!.value;
  for (let i = 1; i < entries.length; i += 1) {
    const val = entries[i]!.value;
    if (val < minVal) minVal = val;
    if (val > maxVal) maxVal = val;
  }

  if (Math.abs(maxVal - minVal) <= 1e-9) {
    return new Set();
  }

  const bestVal = normalizedMode
    ? maxVal
    : metric.higherIsBetter
      ? maxVal
      : minVal;

  return new Set(
    entries
      .filter((entry) => Math.abs(entry.value - bestVal) <= 1e-9)
      .map((entry) => entry.modelId),
  );
}

function formatDelta(
  diff: number,
  unit: MetricUnit,
  normalizedMode: boolean,
  higherIsBetter: boolean,
): { text: string; tone: "better" | "worse" | "neutral" } {
  const isNeutral = Math.abs(diff) <= 1e-9;
  const isBetter =
    !isNeutral &&
    (normalizedMode ? diff > 0 : higherIsBetter ? diff > 0 : diff < 0);
  const tone = isNeutral ? "neutral" : isBetter ? "better" : "worse";

  if (isNeutral) {
    return {
      text: unit === "usd_per_1m" && !normalizedMode ? "$0.00" : "0.0",
      tone,
    };
  }

  const sign = diff > 0 ? "+" : "-";
  const abs = Math.abs(diff);

  if (normalizedMode) {
    return { text: `${sign}${abs.toFixed(1)}`, tone };
  }

  switch (unit) {
    case "usd_per_1m":
      return { text: `${sign}${formatUsdAmount(abs)}`, tone };
    case "tokens": {
      if (abs >= 1_000_000) {
        return { text: `${sign}${Number((abs / 1_000_000).toFixed(2))}M`, tone };
      }
      if (abs >= 1_000) {
        return { text: `${sign}${Number((abs / 1_000).toFixed(1))}k`, tone };
      }
      return { text: `${sign}${Math.round(abs)}`, tone };
    }
    case "seconds":
      return { text: `${sign}${abs.toFixed(2)}s`, tone };
    case "elo":
      return { text: `${sign}${Math.round(abs)}`, tone };
    case "%":
    case "index":
    case "tok_per_s":
      return { text: `${sign}${abs.toFixed(1)}`, tone };
  }
}

interface MetricSection {
  id: SectionId;
  title: string;
  isCore: boolean;
  metrics: MetricDefinition[];
}

interface PositionedMetricSection extends MetricSection {
  isCollapsed: boolean;
  startRowIndex: number;
}

function RemoveModelButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="ml-auto inline-flex h-6 w-6 shrink-0 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-sky)]"
      style={{ color: "var(--text-secondary)" }}
    >
      <X className="h-3 w-3" aria-hidden="true" />
    </button>
  );
}

/**
 * Categorized comparison matrix with smart sparse filtering, auto-promoted
 * Core / Shared capability rows, baseline deltas, emerald winners,
 * hover/focus provenance tooltips, and inline score override triggers.
 */
export function ComparisonMatrix({
  models,
  metrics,
  baselineModelId,
  showSparse,
  normalizedMode,
  unavailableModelIds = [],
  colorByModelId,
  onToggleSparse,
  onToggleNormalized,
  onRemoveModel,
  onPatchScore,
}: ComparisonMatrixProps) {
  const [selectedCategory, setSelectedCategory] =
    useState<CategoryFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedSections, setCollapsedSections] = useState<
    Partial<Record<SectionId, boolean>>
  >({});
  const [uncontrolledSparse, setUncontrolledSparse] = useState(showSparse);
  const [uncontrolledNormalized, setUncontrolledNormalized] =
    useState(normalizedMode);
  const [activeTooltipCell, setActiveTooltipCell] = useState<{
    metricKey: string;
    modelId: string;
  } | null>(null);

  useEffect(() => {
    setUncontrolledSparse(showSparse);
  }, [showSparse]);

  useEffect(() => {
    setUncontrolledNormalized(normalizedMode);
  }, [normalizedMode]);

  useEffect(() => {
    if (!activeTooltipCell) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveTooltipCell(null);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [activeTooltipCell]);

  const effectiveShowSparse = onToggleSparse ? showSparse : uncontrolledSparse;
  const effectiveNormalizedMode = onToggleNormalized
    ? normalizedMode
    : uncontrolledNormalized;

  const handleSparseChange = (nextShow: boolean) => {
    if (onToggleSparse) {
      onToggleSparse(nextShow);
    } else {
      setUncontrolledSparse(nextShow);
    }
  };

  const handleNormalizedChange = (nextNormalized: boolean) => {
    if (onToggleNormalized) {
      onToggleNormalized(nextNormalized);
    } else {
      setUncontrolledNormalized(nextNormalized);
    }
  };

  const unavailableIds = useMemo(() => {
    const resolvedSet = new Set(models.map((model) => model.id));
    return unavailableModelIds.filter((id) => !resolvedSet.has(id));
  }, [models, unavailableModelIds]);

  const baselineModel = useMemo(
    () =>
      baselineModelId
        ? (models.find((model) => model.id === baselineModelId) ?? null)
        : null,
    [models, baselineModelId],
  );

  const coverageByKey = useMemo(() => {
    const counts = new Map<string, number>();
    for (const metric of metrics) {
      let covered = 0;
      for (const model of models) {
        if (hasFiniteScore(model.metrics[metric.key])) {
          covered += 1;
        }
      }
      counts.set(metric.key, covered);
    }
    return counts;
  }, [metrics, models]);

  const minCoverage = models.length < 2 ? 1 : 2;

  const sparseHiddenCount = useMemo(() => {
    if (effectiveShowSparse || models.length === 0) {
      return 0;
    }
    let count = 0;
    for (const metric of metrics) {
      if ((coverageByKey.get(metric.key) ?? 0) < minCoverage) {
        count += 1;
      }
    }
    return count;
  }, [coverageByKey, effectiveShowSparse, metrics, minCoverage, models.length]);

  const coverageFilteredMetrics = useMemo(() => {
    if (effectiveShowSparse) {
      return [...metrics];
    }
    return metrics.filter(
      (metric) => (coverageByKey.get(metric.key) ?? 0) >= minCoverage,
    );
  }, [coverageByKey, effectiveShowSparse, metrics, minCoverage]);

  const coreMetricKeys = useMemo(
    () =>
      computeCoreMetricKeys(
        coverageFilteredMetrics,
        coverageByKey,
        models.length,
      ),
    [coverageByKey, coverageFilteredMetrics, models.length],
  );

  const sections = useMemo<MetricSection[]>(() => {
    const trimmedQuery = searchQuery.trim().toLowerCase();
    const visibleMetrics = coverageFilteredMetrics.filter((metric) => {
      if (selectedCategory !== "all" && metric.category !== selectedCategory) {
        return false;
      }
      if (!trimmedQuery) {
        return true;
      }
      const labelMatch = metric.label.toLowerCase().includes(trimmedQuery);
      const keyMatch = metric.key.toLowerCase().includes(trimmedQuery);
      const descMatch = metric.description
        ? metric.description.toLowerCase().includes(trimmedQuery)
        : false;
      return labelMatch || keyMatch || descMatch;
    });

    if (selectedCategory !== "all") {
      if (visibleMetrics.length === 0) {
        return [];
      }
      return [
        {
          id: selectedCategory,
          title: CATEGORY_SECTION_LABELS[selectedCategory],
          isCore: false,
          metrics: visibleMetrics,
        },
      ];
    }

    const result: MetricSection[] = [];
    const coreRows = visibleMetrics.filter((metric) =>
      coreMetricKeys.has(metric.key),
    );
    if (coreRows.length > 0) {
      result.push({
        id: "core",
        title: "Core / Shared",
        isCore: true,
        metrics: coreRows,
      });
    }

    for (const category of CATEGORY_ORDER) {
      const catRows = visibleMetrics.filter(
        (metric) =>
          metric.category === category && !coreMetricKeys.has(metric.key),
      );
      if (catRows.length > 0) {
        result.push({
          id: category,
          title: CATEGORY_SECTION_LABELS[category],
          isCore: false,
          metrics: catRows,
        });
      }
    }

    return result;
  }, [
    coreMetricKeys,
    coverageFilteredMetrics,
    searchQuery,
    selectedCategory,
  ]);

  const { positionedSections, totalVisibleRows } = useMemo(() => {
    let offset = 0;
    const positioned: PositionedMetricSection[] = sections.map((section) => {
      const isCollapsed = Boolean(collapsedSections[section.id]);
      const startRowIndex = offset;
      if (!isCollapsed) {
        offset += section.metrics.length;
      }
      return {
        ...section,
        isCollapsed,
        startRowIndex,
      };
    });
    return {
      positionedSections: positioned,
      totalVisibleRows: offset,
    };
  }, [collapsedSections, sections]);

  const toggleSection = (sectionId: SectionId) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  };

  return (
    <section
      aria-label="Comparison Matrix"
      className="surface-panel flex flex-col rounded-lg"
    >
      <MatrixControlsBar
        selectedCategory={selectedCategory}
        onSelectCategory={(category) => {
          setSelectedCategory(category);
          if (category !== "all") {
            setCollapsedSections((prev) => ({
              ...prev,
              [category]: false,
            }));
          }
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        showSparse={effectiveShowSparse}
        sparseHiddenCount={sparseHiddenCount}
        onSparseChange={handleSparseChange}
        normalizedMode={effectiveNormalizedMode}
        onNormalizedChange={handleNormalizedChange}
      />

      {models.length === 0 && unavailableIds.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p
            className="text-sm font-medium"
            style={{ color: "var(--text-primary)" }}
          >
            No models in comparison pool
          </p>
          <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
            Select models from the catalog sidebar to inspect scores, deltas,
            and provenance.
          </p>
        </div>
      ) : models.length > 0 && positionedSections.length === 0 ? (
        <div className="px-6 py-10 text-center">
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            No metrics match your current filters.
          </p>
          {(selectedCategory !== "all" || searchQuery || !effectiveShowSparse) && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {(selectedCategory !== "all" || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory("all");
                    setSearchQuery("");
                  }}
                  className="rounded border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{
                    backgroundColor: "var(--bg-surface-elevated)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-primary)",
                  }}
                >
                  Reset filters
                </button>
              )}
              {!effectiveShowSparse && sparseHiddenCount > 0 && (
                <button
                  type="button"
                  onClick={() => handleSparseChange(true)}
                  className="rounded border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{
                    backgroundColor: "var(--accent-emerald-soft)",
                    borderColor: "var(--accent-emerald)",
                    color: "var(--accent-emerald)",
                  }}
                >
                  Show sparse metrics ({sparseHiddenCount})
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr
                className="border-b"
                style={{ borderColor: "var(--border-hairline)" }}
              >
                <th
                  scope="col"
                  className="sticky top-0 left-0 z-30 min-w-[230px] border-r px-4 py-2.5 text-[11px] font-semibold tracking-wide uppercase"
                  style={{
                    backgroundColor: "var(--bg-surface-elevated)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-secondary)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span>Metric</span>
                    <span
                      className="text-[10px] font-normal normal-case"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {effectiveNormalizedMode ? "0–100 scale" : "Raw units"}
                    </span>
                  </div>
                </th>

                {models.map((model, index) => {
                  const seriesColor =
                    colorByModelId?.get(model.id) ?? getPoolSeriesColor(index);
                  const isBaseline = baselineModel?.id === model.id;
                  return (
                    <th
                      key={model.id}
                      scope="col"
                      className="sticky top-0 z-20 min-w-[164px] border-r px-3 py-2.5 align-top last:border-r-0"
                      style={{
                        backgroundColor: isBaseline
                          ? "var(--bg-surface-hover)"
                          : "var(--bg-surface-elevated)",
                        borderColor: "var(--border-hairline)",
                      }}
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: seriesColor }}
                          aria-hidden="true"
                        />
                        <span
                          className="truncate text-xs font-semibold"
                          style={{ color: "var(--text-primary)" }}
                        >
                          {model.name}
                        </span>
                        {model.variant && (
                          <span
                            className="rounded px-1 text-[10px] font-medium"
                            style={{
                              backgroundColor: "var(--bg-surface)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            {model.variant}
                          </span>
                        )}
                        {onRemoveModel && (
                          <RemoveModelButton
                            label={`Remove ${model.name}${model.variant ? ` ${model.variant}` : ""} from pool`}
                            onClick={() => onRemoveModel(model.id)}
                          />
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span
                          className="text-[11px] font-normal"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {model.creator}
                        </span>
                        {isBaseline && (
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: "var(--accent-emerald-soft)",
                              color: "var(--accent-emerald)",
                            }}
                          >
                            Baseline
                          </span>
                        )}
                        {model.isCustom && (
                          <span
                            className="rounded px-1 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: "var(--accent-sky-soft)",
                              color: "var(--accent-sky)",
                            }}
                          >
                            Custom
                          </span>
                        )}
                      </div>
                    </th>
                  );
                })}

                {unavailableIds.map((id) => (
                  <th
                    key={id}
                    scope="col"
                    className="sticky top-0 z-20 min-w-[170px] border-r border-dashed px-3 py-2.5 align-top last:border-r-0"
                    style={{
                      backgroundColor: "var(--bg-surface-elevated)",
                      borderColor: "var(--accent-amber)",
                    }}
                  >
                    <div className="flex items-center gap-1.5">
                      <AlertCircle
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: "var(--accent-amber)" }}
                        aria-hidden="true"
                      />
                      <span
                        className="mono-tabular truncate text-xs font-semibold"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {id}
                      </span>
                      {onRemoveModel && (
                        <RemoveModelButton
                          label={`Remove ${id} from pool`}
                          onClick={() => onRemoveModel(id)}
                        />
                      )}
                    </div>
                    <p
                      className="mt-1 text-[10px] font-normal"
                      style={{ color: "var(--accent-amber)" }}
                    >
                      Unavailable (source offline / missing key)
                    </p>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {positionedSections.length === 0 ? (
                <tr>
                  <td
                    colSpan={1 + models.length + unavailableIds.length}
                    className="px-4 py-6 text-center text-xs"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    All staged pool models are currently unavailable. Restore
                    offline sources or API keys, or enable &ldquo;Show sparse
                    metrics&rdquo; to inspect metric definitions.
                  </td>
                </tr>
              ) : (
                positionedSections.map((section) => (
                  <SectionGroup
                    key={section.id}
                    section={section}
                    models={models}
                    unavailableIds={unavailableIds}
                    baselineModel={baselineModel}
                    normalizedMode={effectiveNormalizedMode}
                    totalVisibleRows={totalVisibleRows}
                    activeTooltipCell={activeTooltipCell}
                    onToggleSection={() => toggleSection(section.id)}
                    onOpenTooltip={(metricKey, modelId) =>
                      setActiveTooltipCell({ metricKey, modelId })
                    }
                    onCloseTooltip={(metricKey, modelId) =>
                      setActiveTooltipCell((prev) =>
                        prev?.metricKey === metricKey && prev.modelId === modelId
                          ? null
                          : prev,
                      )
                    }
                    onPatchScore={onPatchScore}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

interface MatrixControlsBarProps {
  selectedCategory: CategoryFilter;
  onSelectCategory: (category: CategoryFilter) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  showSparse: boolean;
  sparseHiddenCount: number;
  onSparseChange: (show: boolean) => void;
  normalizedMode: boolean;
  onNormalizedChange: (normalized: boolean) => void;
}

function MatrixControlsBar({
  selectedCategory,
  onSelectCategory,
  searchQuery,
  onSearchChange,
  showSparse,
  sparseHiddenCount,
  onSparseChange,
  normalizedMode,
  onNormalizedChange,
}: MatrixControlsBarProps) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
      style={{ borderColor: "var(--border-hairline)" }}
    >
      <div
        role="group"
        aria-label="Metric category filters"
        className="flex flex-wrap items-center gap-1.5"
      >
        {CATEGORY_FILTERS.map((filter) => {
          const active = selectedCategory === filter.id;
          return (
            <button
              key={filter.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectCategory(filter.id)}
              className="rounded-md border px-2.5 py-1 text-xs font-medium transition-colors"
              style={{
                backgroundColor: active
                  ? "var(--accent-emerald-soft)"
                  : "var(--bg-surface-elevated)",
                borderColor: active
                  ? "var(--accent-emerald)"
                  : "var(--border-hairline)",
                color: active
                  ? "var(--accent-emerald)"
                  : "var(--text-secondary)",
              }}
            >
              {filter.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5"
            style={{ color: "var(--text-muted)" }}
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search metrics"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search metrics..."
            className="h-7 w-48 rounded-md border pr-7 pl-8 text-xs outline-none transition-colors focus:border-[var(--border-strong)]"
            style={{
              backgroundColor: "var(--bg-input)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear metric search"
              onClick={() => onSearchChange("")}
              className="absolute right-1.5 rounded p-0.5 hover:bg-[var(--bg-surface-hover)]"
              style={{ color: "var(--text-muted)" }}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <label
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs select-none"
          style={{
            backgroundColor: "var(--bg-surface-elevated)",
            borderColor: "var(--border-hairline)",
            color: "var(--text-secondary)",
          }}
        >
          <input
            type="checkbox"
            checked={showSparse}
            onChange={(event) => onSparseChange(event.target.checked)}
            className="h-3.5 w-3.5 rounded accent-[var(--accent-emerald)]"
          />
          <span>Show sparse metrics (&lt;2 pool models)</span>
          {!showSparse && sparseHiddenCount > 0 && (
            <span
              className="mono-tabular rounded px-1 text-[10px]"
              style={{
                backgroundColor: "var(--bg-surface)",
                color: "var(--text-muted)",
              }}
            >
              {sparseHiddenCount} hidden
            </span>
          )}
        </label>

        <div
          role="group"
          aria-label="Score scale mode"
          className="inline-flex rounded-md border p-0.5"
          style={{
            backgroundColor: "var(--bg-input)",
            borderColor: "var(--border-hairline)",
          }}
        >
          <button
            type="button"
            aria-pressed={!normalizedMode}
            onClick={() => onNormalizedChange(false)}
            className="rounded px-2 py-0.5 text-xs font-medium transition-colors"
            style={{
              backgroundColor: !normalizedMode
                ? "var(--bg-surface-elevated)"
                : "transparent",
              color: !normalizedMode
                ? "var(--text-primary)"
                : "var(--text-muted)",
            }}
          >
            Raw
          </button>
          <button
            type="button"
            aria-pressed={normalizedMode}
            onClick={() => onNormalizedChange(true)}
            className="rounded px-2 py-0.5 text-xs font-medium transition-colors"
            style={{
              backgroundColor: normalizedMode
                ? "var(--accent-sky-soft)"
                : "transparent",
              color: normalizedMode ? "var(--accent-sky)" : "var(--text-muted)",
            }}
          >
            Normalized (0–100)
          </button>
        </div>
      </div>
    </div>
  );
}

interface SectionGroupProps {
  section: PositionedMetricSection;
  models: readonly CanonicalModel[];
  unavailableIds: readonly string[];
  baselineModel: CanonicalModel | null;
  normalizedMode: boolean;
  totalVisibleRows: number;
  activeTooltipCell: { metricKey: string; modelId: string } | null;
  onToggleSection: () => void;
  onOpenTooltip: (metricKey: string, modelId: string) => void;
  onCloseTooltip: (metricKey: string, modelId: string) => void;
  onPatchScore: (modelId: string, metricKey: string) => void;
}

function SectionGroup({
  section,
  models,
  unavailableIds,
  baselineModel,
  normalizedMode,
  totalVisibleRows,
  activeTooltipCell,
  onToggleSection,
  onOpenTooltip,
  onCloseTooltip,
  onPatchScore,
}: SectionGroupProps) {
  const trailingColSpan = models.length + unavailableIds.length;

  return (
    <>
      <tr
        className="border-b"
        style={{
          backgroundColor: "var(--bg-surface-elevated)",
          borderColor: "var(--border-hairline)",
        }}
      >
        <td
          className="sticky left-0 z-10 border-r px-3 py-1.5"
          style={{
            backgroundColor: "var(--bg-surface-elevated)",
            borderColor: "var(--border-hairline)",
          }}
        >
          <button
            type="button"
            aria-expanded={!section.isCollapsed}
            onClick={onToggleSection}
            className="flex w-full items-center gap-1.5 text-left text-[11px] font-semibold tracking-wide uppercase"
            style={{
              color: section.isCore
                ? "var(--accent-emerald)"
                : "var(--text-secondary)",
            }}
          >
            {section.isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            )}
            {section.isCore && (
              <Layers className="h-3 w-3 shrink-0" aria-hidden="true" />
            )}
            <span>{section.title}</span>
            <span
              className="mono-tabular rounded px-1.5 py-0.5 text-[10px] font-medium normal-case"
              style={{
                backgroundColor: "var(--bg-surface)",
                color: "var(--text-muted)",
              }}
            >
              {section.metrics.length}
            </span>
          </button>
        </td>
        {trailingColSpan > 0 && (
          <td
            colSpan={trailingColSpan}
            style={{ backgroundColor: "var(--bg-surface-elevated)" }}
          />
        )}
      </tr>

      {!section.isCollapsed &&
        section.metrics.map((metric, metricIdx) => {
          const rowIndex = section.startRowIndex + metricIdx;
          const winnerIds = computeRowWinnerIds(metric, models, normalizedMode);
          const baselineCell = baselineModel
            ? baselineModel.metrics[metric.key]
            : undefined;
          const baselineDisplayValue = baselineModel
            ? getDisplayValue(baselineCell, normalizedMode)
            : null;
          const tooltipPlacement =
            rowIndex >= totalVisibleRows - 2 && rowIndex >= 1 ? "top" : "bottom";

          return (
            <tr
              key={metric.key}
              className="group border-b transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{ borderColor: "var(--border-hairline)" }}
            >
              <th
                scope="row"
                title={metric.description}
                className="sticky left-0 z-10 border-r bg-[var(--bg-surface)] px-4 py-2.5 align-middle font-normal transition-colors group-hover:bg-[var(--bg-surface-hover)]"
                style={{ borderColor: "var(--border-hairline)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className="truncate text-xs font-medium"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {metric.label}
                    </span>
                    {section.isCore && (
                      <span
                        className="rounded px-1 py-0.5 text-[9px] font-medium"
                        style={{
                          backgroundColor: "var(--bg-surface-elevated)",
                          color: "var(--text-muted)",
                        }}
                      >
                        {CATEGORY_SHORT_LABELS[metric.category]}
                      </span>
                    )}
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-1 text-[10px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <span className="mono-tabular">
                      {normalizedMode
                        ? "0–100"
                        : formatMetricUnitLabel(metric.unit)}
                    </span>
                    {metric.higherIsBetter ? (
                      <span title="Higher is better" aria-label="Higher is better">
                        <ArrowUp className="h-3 w-3" />
                      </span>
                    ) : (
                      <span title="Lower is better" aria-label="Lower is better">
                        <ArrowDown className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                </div>
              </th>

              {models.map((model, colIndex) => (
                <MatrixDataCell
                  key={model.id}
                  metric={metric}
                  model={model}
                  isWinner={winnerIds.has(model.id)}
                  isBaselineCol={baselineModel?.id === model.id}
                  baselineDisplayValue={baselineDisplayValue}
                  normalizedMode={normalizedMode}
                  isTooltipOpen={
                    activeTooltipCell?.metricKey === metric.key &&
                    activeTooltipCell.modelId === model.id
                  }
                  tooltipAlign={
                    colIndex >= models.length - 1 && models.length > 1
                      ? "right"
                      : "left"
                  }
                  tooltipPlacement={tooltipPlacement}
                  onOpenTooltip={() => onOpenTooltip(metric.key, model.id)}
                  onCloseTooltip={() => onCloseTooltip(metric.key, model.id)}
                  onPatchScore={() => onPatchScore(model.id, metric.key)}
                />
              ))}

              {unavailableIds.map((id) => (
                <td
                  key={id}
                  className="border-r px-3 py-2 text-xs last:border-r-0"
                  style={{
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-muted)",
                  }}
                >
                  —
                </td>
              ))}
            </tr>
          );
        })}
    </>
  );
}

interface MatrixDataCellProps {
  metric: MetricDefinition;
  model: CanonicalModel;
  isWinner: boolean;
  isBaselineCol: boolean;
  baselineDisplayValue: number | null;
  normalizedMode: boolean;
  isTooltipOpen: boolean;
  tooltipAlign: "left" | "right";
  tooltipPlacement: "top" | "bottom";
  onOpenTooltip: () => void;
  onCloseTooltip: () => void;
  onPatchScore: () => void;
}

function MatrixDataCell({
  metric,
  model,
  isWinner,
  isBaselineCol,
  baselineDisplayValue,
  normalizedMode,
  isTooltipOpen,
  tooltipAlign,
  tooltipPlacement,
  onOpenTooltip,
  onCloseTooltip,
  onPatchScore,
}: MatrixDataCellProps) {
  const cellRef = useRef<HTMLTableCellElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const tooltipId = `provenance-tooltip-${metric.key}-${model.id}`;

  const isTargetInsideAnchorOrTooltip = (target: EventTarget | null) => {
    if (typeof Node === "undefined" || !(target instanceof Node)) {
      return false;
    }
    return Boolean(
      cellRef.current?.contains(target) || tooltipRef.current?.contains(target),
    );
  };

  const cell = model.metrics[metric.key];
  const displayValue = getDisplayValue(cell, normalizedMode);
  const delta =
    !isBaselineCol && displayValue !== null && baselineDisplayValue !== null
      ? formatDelta(
          displayValue - baselineDisplayValue,
          metric.unit,
          normalizedMode,
          metric.higherIsBetter,
        )
      : null;

  return (
    <td
      ref={cellRef}
      data-testid={`cell-${metric.key}-${model.id}`}
      data-winner={isWinner ? "true" : "false"}
      onMouseEnter={onOpenTooltip}
      onMouseLeave={(event) => {
        if (!isTargetInsideAnchorOrTooltip(event.relatedTarget)) {
          onCloseTooltip();
        }
      }}
      onFocus={onOpenTooltip}
      onBlur={(event) => {
        if (!isTargetInsideAnchorOrTooltip(event.relatedTarget)) {
          onCloseTooltip();
        }
      }}
      className="relative border-r px-3 py-2 align-middle last:border-r-0"
      style={{
        borderColor: "var(--border-hairline)",
        backgroundColor: isWinner
          ? "var(--accent-emerald-soft)"
          : isBaselineCol
            ? "rgba(148, 163, 184, 0.04)"
            : undefined,
      }}
    >
      <button
        type="button"
        onClick={onPatchScore}
        aria-describedby={isTooltipOpen ? tooltipId : undefined}
        aria-label={`Edit ${metric.label} score for ${model.name}`}
        className="group/cell flex w-full flex-col items-start gap-1 rounded px-1 py-0.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)] focus:outline-2 focus:outline-[var(--accent-sky)]"
      >
        <div className="flex w-full items-center justify-between gap-2">
          <div className="flex items-baseline gap-1.5">
            {displayValue !== null ? (
              <span
                className="mono-tabular text-[13px] font-semibold"
                style={{
                  color: isWinner
                    ? "var(--accent-emerald)"
                    : "var(--text-primary)",
                }}
              >
                {normalizedMode
                  ? displayValue.toFixed(1)
                  : formatCompactScore(displayValue, metric.unit)}
              </span>
            ) : (
              <span
                className="mono-tabular text-xs"
                style={{ color: "var(--text-muted)" }}
              >
                N/A
              </span>
            )}

            {delta && (
              <span
                className="mono-tabular rounded px-1 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor:
                    delta.tone === "better"
                      ? "var(--accent-emerald-soft)"
                      : delta.tone === "worse"
                        ? "var(--accent-rose-soft)"
                        : "var(--bg-surface-elevated)",
                  color:
                    delta.tone === "better"
                      ? "var(--accent-emerald)"
                      : delta.tone === "worse"
                        ? "var(--accent-rose)"
                        : "var(--text-muted)",
                }}
              >
                {delta.text}
              </span>
            )}
          </div>

          <Pencil
            className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover/cell:opacity-75 group-focus-visible/cell:opacity-75"
            style={{ color: "var(--text-muted)" }}
            aria-hidden="true"
          />
        </div>

        {(cell?.isOverridden || cell?.isInherited) && (
          <div className="flex flex-wrap items-center gap-1">
            {cell.isOverridden && (
              <span
                className="rounded px-1 py-0.5 text-[9px] font-medium"
                style={{
                  backgroundColor: "var(--accent-amber-soft)",
                  color: "var(--accent-amber)",
                }}
              >
                Edited
              </span>
            )}
            {cell.isInherited && (
              <span
                className="rounded px-1 py-0.5 text-[9px] font-medium"
                style={{
                  backgroundColor: "var(--accent-sky-soft)",
                  color: "var(--accent-sky)",
                }}
              >
                Inherited
              </span>
            )}
          </div>
        )}
      </button>

      {isTooltipOpen && (
        <ProvenanceTooltip
          id={tooltipId}
          modelName={model.name}
          metric={metric}
          cell={cell}
          anchorRef={cellRef}
          tooltipRef={tooltipRef}
          align={tooltipAlign}
          placement={tooltipPlacement}
          onMouseEnter={onOpenTooltip}
          onMouseLeave={(event) => {
            if (!isTargetInsideAnchorOrTooltip(event.relatedTarget)) {
              onCloseTooltip();
            }
          }}
          onBlur={(event) => {
            if (!isTargetInsideAnchorOrTooltip(event.relatedTarget)) {
              onCloseTooltip();
            }
          }}
        />
      )}
    </td>
  );
}
