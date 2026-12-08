import type { CanonicalModel, MetricDefinition } from "@model-compare/shared";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Filter,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
} from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import type { HfSearchResult } from "../lib/api.js";

const DEFAULT_OPS_METRIC_KEYS = new Set([
  "input_price_per_1m",
  "output_price_per_1m",
  "blended_price_per_1m",
  "context_length",
  "max_output_tokens",
  "output_speed_tps",
  "ttft_seconds",
]);

const MAJOR_PROVIDERS = new Set([
  "openai",
  "anthropic",
  "google",
  "deepseek",
  "qwen",
  "meta",
  "xai",
  "mistral",
]);

const INITIAL_RENDER_LIMIT = 150;

function normalizeProviderKey(creator: string): string {
  const normalized = creator.trim().toLowerCase();
  return normalized === "alibaba" ? "qwen" : normalized;
}

function getOpsKeySet(metrics?: readonly MetricDefinition[]): Set<string> {
  if (!metrics || metrics.length === 0) {
    return DEFAULT_OPS_METRIC_KEYS;
  }
  const ops = new Set(DEFAULT_OPS_METRIC_KEYS);
  for (const metric of metrics) {
    if (metric.category === "ops") {
      ops.add(metric.key);
    }
  }
  return ops;
}

function countBenchmarkScores(
  model: CanonicalModel,
  opsKeys: ReadonlySet<string>,
): number {
  let count = 0;
  for (const [key, cell] of Object.entries(model.metrics)) {
    if (opsKeys.has(key)) continue;
    if (cell.value !== null && Number.isFinite(cell.value)) {
      count += 1;
    }
  }
  return count;
}

function parseReleaseTime(releaseDate?: string | null): number {
  if (!releaseDate) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(releaseDate);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function compareFlagshipCandidates(
  a: { model: CanonicalModel; benchmarkCount: number; releaseTime: number },
  b: { model: CanonicalModel; benchmarkCount: number; releaseTime: number },
): number {
  if (b.benchmarkCount !== a.benchmarkCount) {
    return b.benchmarkCount - a.benchmarkCount;
  }
  if (b.releaseTime !== a.releaseTime) {
    return b.releaseTime - a.releaseTime;
  }
  const variantPenaltyA = a.model.variant === null ? 0 : 1;
  const variantPenaltyB = b.model.variant === null ? 0 : 1;
  if (variantPenaltyA !== variantPenaltyB) {
    return variantPenaltyA - variantPenaltyB;
  }
  return a.model.name.localeCompare(b.model.name);
}

/**
 * Select up to `limit` flagship models from distinct major providers,
 * prioritizing highest benchmark coverage and newest release dates.
 */
export function pickDefaultFlagshipPool(
  models: readonly CanonicalModel[],
  metrics?: readonly MetricDefinition[],
  limit = 4,
): string[] {
  if (models.length === 0 || limit <= 0) {
    return [];
  }

  const opsKeys = getOpsKeySet(metrics);
  const scoredCandidates = models
    .filter((model) => !model.isCustom)
    .map((model) => ({
      model,
      providerKey: normalizeProviderKey(model.creator),
      benchmarkCount: countBenchmarkScores(model, opsKeys),
      releaseTime: parseReleaseTime(model.releaseDate),
    }))
    .filter((entry) => entry.benchmarkCount > 0);

  if (scoredCandidates.length === 0) {
    return [];
  }

  const bestByProvider = new Map<
    string,
    (typeof scoredCandidates)[number]
  >();

  for (const candidate of scoredCandidates) {
    const existing = bestByProvider.get(candidate.providerKey);
    if (!existing || compareFlagshipCandidates(candidate, existing) < 0) {
      bestByProvider.set(candidate.providerKey, candidate);
    }
  }

  const rankedProviders = Array.from(bestByProvider.values()).sort((a, b) => {
    const aMajor = MAJOR_PROVIDERS.has(a.providerKey) ? 0 : 1;
    const bMajor = MAJOR_PROVIDERS.has(b.providerKey) ? 0 : 1;
    if (aMajor !== bMajor) {
      return aMajor - bMajor;
    }
    return compareFlagshipCandidates(a, b);
  });

  return rankedProviders.slice(0, limit).map((entry) => entry.model.id);
}

function getModelContextLength(model: CanonicalModel): number | null {
  if (
    model.contextLength !== null &&
    model.contextLength !== undefined &&
    Number.isFinite(model.contextLength)
  ) {
    return model.contextLength;
  }
  const cellVal = model.metrics.context_length?.value;
  return cellVal !== undefined && cellVal !== null && Number.isFinite(cellVal)
    ? cellVal
    : null;
}

function getModelInputPrice(model: CanonicalModel): number | null {
  const cellVal = model.metrics.input_price_per_1m?.value;
  return cellVal !== undefined && cellVal !== null && Number.isFinite(cellVal)
    ? cellVal
    : null;
}

function formatContextBadge(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    const rounded = Math.round(millions);
    return Math.abs(millions - rounded) < 0.05
      ? `${rounded}M ctx`
      : `${millions.toFixed(1)}M ctx`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K ctx`;
  }
  return `${tokens} ctx`;
}

function formatPriceBadge(price: number): string {
  if (price === 0) return "$0/M";
  if (price < 0.01) return `$${price.toFixed(4)}/M`;
  if (price < 1) return `$${price.toFixed(2)}/M`;
  return `$${Number.isInteger(price) ? price : price.toFixed(2)}/M`;
}

export interface CatalogSidebarProps {
  models: readonly CanonicalModel[];
  metrics?: readonly MetricDefinition[];
  poolIds: readonly string[];
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onTogglePool: (modelId: string) => void;
  onSearchHf: (
    query: string,
  ) => Promise<HfSearchResult[]> | HfSearchResult[] | void;
  onImportHf: (result: HfSearchResult) => Promise<unknown> | void;
  onOpenCustomModal: () => void;
}

type AccessFilter = "all" | "open" | "proprietary";
type SortOrder = "release-date" | "name" | "default";

/**
 * Collapsible left catalog directory with search, multi-facet filtering,
 * on-demand Hugging Face lookup/import, and one-click comparison pool toggling.
 */
export function CatalogSidebar({
  models,
  metrics,
  poolIds,
  collapsed,
  onToggleCollapse,
  onTogglePool,
  onSearchHf,
  onImportHf,
  onOpenCustomModal,
}: CatalogSidebarProps) {
  const [internalCollapsed, setInternalCollapsed] = useState(false);
  const isCollapsed = collapsed ?? internalCollapsed;

  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<SortOrder>("release-date");
  const [providerFilter, setProviderFilter] = useState("all");
  const [accessFilter, setAccessFilter] = useState<AccessFilter>("all");
  const [minContext, setMinContext] = useState(0);
  const [maxInputPrice, setMaxInputPrice] = useState("");
  const [hasScoresOnly, setHasScoresOnly] = useState(false);
  const [filtersExpanded, setFiltersExpanded] = useState(true);
  const [showAllRows, setShowAllRows] = useState(false);

  const [hfPanelOpen, setHfPanelOpen] = useState(false);
  const [hfQuery, setHfQuery] = useState("");
  const [hfResults, setHfResults] = useState<HfSearchResult[]>([]);
  const [hfSearching, setHfSearching] = useState(false);
  const [hfSearchedOnce, setHfSearchedOnce] = useState(false);
  const [hfError, setHfError] = useState<string | null>(null);
  const [importingRepoId, setImportingRepoId] = useState<string | null>(null);
  const [importedRepoIds, setImportedRepoIds] = useState<Set<string>>(
    () => new Set(),
  );

  const opsKeys = useMemo(() => getOpsKeySet(metrics), [metrics]);
  const poolIdSet = useMemo(() => new Set(poolIds), [poolIds]);

  const providers = useMemo(() => {
    const unique = new Set<string>();
    for (const model of models) {
      if (model.creator.trim()) {
        unique.add(model.creator.trim());
      }
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [models]);

  const modelScoreCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of models) {
      counts.set(model.id, countBenchmarkScores(model, opsKeys));
    }
    return counts;
  }, [models, opsKeys]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    providerFilter !== "all" ||
    accessFilter !== "all" ||
    minContext > 0 ||
    maxInputPrice !== "" ||
    hasScoresOnly;

  const filteredModels = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const parsedMaxPrice =
      maxInputPrice === "" ? null : Number.parseFloat(maxInputPrice);

    const matched = models.filter((model) => {
      if (query) {
        const haystack = [
          model.name,
          model.creator,
          model.variant ?? "",
          model.id,
          model.hfRepoId ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) {
          return false;
        }
      }

      if (providerFilter !== "all" && model.creator !== providerFilter) {
        return false;
      }

      if (accessFilter === "open" && !model.isOpenWeights) {
        return false;
      }
      if (accessFilter === "proprietary" && model.isOpenWeights) {
        return false;
      }

      if (minContext > 0) {
        const ctx = getModelContextLength(model);
        if (ctx === null || ctx < minContext) {
          return false;
        }
      }

      if (parsedMaxPrice !== null && Number.isFinite(parsedMaxPrice)) {
        const price = getModelInputPrice(model);
        if (price === null || price > parsedMaxPrice) {
          return false;
        }
      }

      if (hasScoresOnly) {
        const scoreCount = modelScoreCounts.get(model.id) ?? 0;
        if (scoreCount === 0) {
          return false;
        }
      }

      return true;
    });

    return matched.sort((a, b) => {
      if (sortOrder === "name") return a.name.localeCompare(b.name);
      if (sortOrder === "default") {
        const scoreDiff =
          (modelScoreCounts.get(b.id) ?? 0) - (modelScoreCounts.get(a.id) ?? 0);
        if (scoreDiff !== 0) return scoreDiff;
      }
      const aReleaseTime = parseReleaseTime(a.releaseDate);
      const bReleaseTime = parseReleaseTime(b.releaseDate);
      if (aReleaseTime !== bReleaseTime) return bReleaseTime - aReleaseTime;
      return a.name.localeCompare(b.name);
    });
  }, [
    models,
    searchQuery,
    sortOrder,
    providerFilter,
    accessFilter,
    minContext,
    maxInputPrice,
    hasScoresOnly,
    modelScoreCounts,
  ]);

  const visibleModels =
    showAllRows || hasActiveFilters
      ? filteredModels
      : filteredModels.slice(0, INITIAL_RENDER_LIMIT);

  const handleToggleCollapse = () => {
    if (onToggleCollapse) {
      onToggleCollapse();
    } else {
      setInternalCollapsed((prev) => !prev);
    }
  };

  const handleResetFilters = () => {
    setSearchQuery("");
    setProviderFilter("all");
    setAccessFilter("all");
    setMinContext(0);
    setMaxInputPrice("");
    setHasScoresOnly(false);
  };

  const handleToggleHfPanel = () => {
    const nextOpen = !hfPanelOpen;
    setHfPanelOpen(nextOpen);
    if (nextOpen && !hfQuery.trim() && searchQuery.trim()) {
      setHfQuery(searchQuery.trim());
    }
  };

  const handleHfSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = hfQuery.trim();
    if (!trimmed) return;
    setHfSearching(true);
    setHfError(null);
    try {
      const results = await onSearchHf(trimmed);
      if (Array.isArray(results)) {
        setHfResults(results);
      }
      setHfSearchedOnce(true);
    } catch (error) {
      setHfError(
        error instanceof Error ? error.message : "Hugging Face lookup failed",
      );
    } finally {
      setHfSearching(false);
    }
  };

  const handleImportResult = async (result: HfSearchResult) => {
    setImportingRepoId(result.hfRepoId);
    setHfError(null);
    try {
      await onImportHf(result);
      setImportedRepoIds((prev) => {
        const next = new Set(prev);
        next.add(result.hfRepoId);
        return next;
      });
    } catch (error) {
      setHfError(
        error instanceof Error ? error.message : "Hugging Face import failed",
      );
    } finally {
      setImportingRepoId(null);
    }
  };

  if (isCollapsed) {
    return (
      <aside
        aria-label="Model Catalog"
        className="flex h-full w-12 shrink-0 flex-col items-center justify-between border-r py-3"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
        }}
      >
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={handleToggleCollapse}
            aria-label="Expand catalog sidebar"
            title="Expand catalog sidebar"
            className="flex h-8 w-8 items-center justify-center rounded-md border transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{
              borderColor: "var(--border-hairline)",
              color: "var(--text-secondary)",
            }}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <span
            className="mono-tabular text-[11px] font-medium"
            style={{ color: "var(--text-muted)" }}
            title={`${models.length} models synced`}
          >
            {models.length}
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenCustomModal}
          aria-label="Add custom model"
          title="Add custom model"
          className="flex h-8 w-8 items-center justify-center rounded-md border transition-colors hover:bg-[var(--bg-surface-hover)]"
          style={{
            borderColor: "var(--border-hairline)",
            color: "var(--text-secondary)",
          }}
        >
          <Plus className="h-4 w-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Model Catalog"
      className="flex h-full w-80 shrink-0 flex-col border-r"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      {/* Sidebar Header */}
      <div
        className="flex items-center justify-between border-b px-3 py-2.5"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="flex items-center gap-2">
          <Database
            className="h-4 w-4"
            style={{ color: "var(--text-secondary)" }}
          />
          <span
            className="text-xs font-semibold tracking-wider uppercase"
            style={{ color: "var(--text-secondary)" }}
          >
            Catalog
          </span>
          <span
            className="mono-tabular rounded px-1.5 py-0.5 text-[11px]"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              color: "var(--text-muted)",
            }}
          >
            {filteredModels.length}/{models.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setFiltersExpanded((prev) => !prev)}
            aria-label="Toggle filters"
            title="Toggle filters"
            className="flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{
              color: filtersExpanded
                ? "var(--text-primary)"
                : "var(--text-muted)",
            }}
          >
            <Filter className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleToggleCollapse}
            aria-label="Collapse catalog sidebar"
            title="Collapse catalog sidebar"
            className="flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Search + Hugging Face Lookup Trigger */}
      <div
        className="space-y-2 border-b p-3"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: "var(--text-muted)" }}
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search models or providers..."
            aria-label="Search models"
            className="w-full rounded-md border py-1.5 pr-2.5 pl-8 text-xs outline-none focus:border-[var(--accent-sky)]"
            style={{
              backgroundColor: "var(--bg-input)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          />
        </div>

        <label className="flex flex-col gap-1">
          <span
            className="text-[10px] font-medium uppercase"
            style={{ color: "var(--text-muted)" }}
          >
            Sort by
          </span>
          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as SortOrder)}
            className="w-full rounded border px-2 py-1.5 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-sky)]"
            style={{
              backgroundColor: "var(--bg-input)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          >
            <option value="release-date">Release date (newest first)</option>
            <option value="name">Name (A–Z)</option>
            <option value="default">Default (benchmark coverage)</option>
          </select>
        </label>

        <button
          type="button"
          onClick={handleToggleHfPanel}
          aria-expanded={hfPanelOpen}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
          style={{
            backgroundColor: hfPanelOpen
              ? "var(--accent-sky-soft)"
              : "var(--bg-surface-elevated)",
            borderColor: hfPanelOpen
              ? "var(--accent-sky)"
              : "var(--border-hairline)",
            color: hfPanelOpen ? "var(--accent-sky)" : "var(--text-secondary)",
          }}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>Lookup on Hugging Face</span>
        </button>

        {hfPanelOpen && (
          <div
            className="space-y-2 rounded-md border p-2.5"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              borderColor: "var(--border-hairline)",
            }}
          >
            <form onSubmit={handleHfSubmit} className="flex gap-1.5">
              <input
                type="text"
                value={hfQuery}
                onChange={(e) => setHfQuery(e.target.value)}
                placeholder="Search Hugging Face repo or name..."
                aria-label="Hugging Face query"
                className="min-w-0 flex-1 rounded border px-2 py-1 text-xs outline-none focus:border-[var(--accent-sky)]"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              />
              <button
                type="submit"
                disabled={hfSearching || !hfQuery.trim()}
                className="inline-flex shrink-0 items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium disabled:opacity-50"
                style={{
                  backgroundColor: "var(--accent-sky-soft)",
                  borderColor: "var(--accent-sky)",
                  color: "var(--accent-sky)",
                }}
              >
                {hfSearching ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  "Search"
                )}
              </button>
            </form>

            {hfError && (
              <p className="text-[11px]" style={{ color: "var(--accent-rose)" }}>
                {hfError}
              </p>
            )}

            {!hfSearching &&
              !hfError &&
              hfSearchedOnce &&
              hfResults.length === 0 && (
                <p
                  className="text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  No Hugging Face models found for &ldquo;{hfQuery.trim()}&rdquo;.
                </p>
              )}

            {hfResults.length > 0 && (
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
                {hfResults.map((result) => {
                  const alreadyInCatalog =
                    importedRepoIds.has(result.hfRepoId) ||
                    models.some(
                      (m) =>
                        m.hfRepoId?.toLowerCase() ===
                        result.hfRepoId.toLowerCase(),
                    );
                  const isImporting = importingRepoId === result.hfRepoId;

                  return (
                    <div
                      key={result.hfRepoId}
                      className="flex items-center justify-between gap-2 rounded border px-2 py-1.5"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        borderColor: "var(--border-hairline)",
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className="truncate text-xs font-medium"
                          style={{ color: "var(--text-primary)" }}
                        >
                          {result.rawName}
                        </div>
                        <div
                          className="mono-tabular truncate text-[10px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {result.hfRepoId}
                        </div>
                        <div
                          className="mono-tabular mt-0.5 flex items-center gap-2 text-[10px]"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          <span>{result.creator}</span>
                          <span>
                            Avg:{" "}
                            {result.averageScore !== null
                              ? `${result.averageScore.toFixed(1)}%`
                              : "N/A"}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isImporting}
                        onClick={() => handleImportResult(result)}
                        className="shrink-0 rounded border px-2 py-1 text-[11px] font-medium transition-colors"
                        style={{
                          backgroundColor: alreadyInCatalog
                            ? "var(--accent-emerald-soft)"
                            : "var(--bg-surface-elevated)",
                          borderColor: alreadyInCatalog
                            ? "var(--accent-emerald)"
                            : "var(--border-strong)",
                          color: alreadyInCatalog
                            ? "var(--accent-emerald)"
                            : "var(--text-primary)",
                        }}
                      >
                        {isImporting
                          ? "Importing..."
                          : alreadyInCatalog
                            ? "Imported"
                            : "Import"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Facet Filters */}
      {filtersExpanded && (
        <div
          className="space-y-2 border-b px-3 py-2.5 text-xs"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span
                className="text-[10px] font-medium uppercase"
                style={{ color: "var(--text-muted)" }}
              >
                Provider
              </span>
              <select
                aria-label="Provider"
                value={providerFilter}
                onChange={(e) => setProviderFilter(e.target.value)}
                className="rounded border px-2 py-1 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              >
                <option value="all">All Providers</option>
                {providers.map((provider) => (
                  <option key={provider} value={provider}>
                    {provider}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span
                className="text-[10px] font-medium uppercase"
                style={{ color: "var(--text-muted)" }}
              >
                Access
              </span>
              <select
                aria-label="Access"
                value={accessFilter}
                onChange={(e) =>
                  setAccessFilter(e.target.value as AccessFilter)
                }
                className="rounded border px-2 py-1 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              >
                <option value="all">All</option>
                <option value="open">Open Weights</option>
                <option value="proprietary">Proprietary</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span
                className="text-[10px] font-medium uppercase"
                style={{ color: "var(--text-muted)" }}
              >
                Min Context
              </span>
              <select
                aria-label="Min Context"
                value={String(minContext)}
                onChange={(e) => setMinContext(Number(e.target.value))}
                className="mono-tabular rounded border px-2 py-1 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              >
                <option value="0">Any</option>
                <option value="32000">32K+</option>
                <option value="128000">128K+</option>
                <option value="200000">200K+</option>
                <option value="1000000">1M+</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span
                className="text-[10px] font-medium uppercase"
                style={{ color: "var(--text-muted)" }}
              >
                Max Input Price
              </span>
              <select
                aria-label="Max Input Price"
                value={maxInputPrice}
                onChange={(e) => setMaxInputPrice(e.target.value)}
                className="mono-tabular rounded border px-2 py-1 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              >
                <option value="">Any</option>
                <option value="0.5">≤ $0.50/M</option>
                <option value="1">≤ $1.00/M</option>
                <option value="3">≤ $3.00/M</option>
                <option value="10">≤ $10.00/M</option>
                <option value="25">≤ $25.00/M</option>
              </select>
            </label>
          </div>

          <div className="flex items-center justify-between pt-0.5">
            <label
              className="flex cursor-pointer items-center gap-1.5 text-[11px]"
              style={{ color: "var(--text-secondary)" }}
            >
              <input
                type="checkbox"
                checked={hasScoresOnly}
                onChange={(e) => setHasScoresOnly(e.target.checked)}
                className="rounded"
              />
              <span>Has Benchmark Scores</span>
            </label>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1 text-[11px] hover:underline"
                style={{ color: "var(--accent-sky)" }}
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Scrollable Model List */}
      <div className="min-h-0 flex-1 overflow-y-auto divide-y">
        {visibleModels.length === 0 ? (
          <div
            className="px-4 py-8 text-center text-xs"
            style={{ color: "var(--text-muted)" }}
          >
            No models match the active filters.
          </div>
        ) : (
          visibleModels.map((model) => {
            const inPool = poolIdSet.has(model.id);
            const contextTokens = getModelContextLength(model);
            const inputPrice = getModelInputPrice(model);
            const scoreCount = modelScoreCounts.get(model.id) ?? 0;

            return (
              <div
                key={model.id}
                className="flex items-start justify-between gap-2 px-3 py-2.5 transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={{ borderColor: "var(--border-hairline)" }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <span
                      className="truncate text-xs font-medium"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {model.name}
                    </span>
                    {model.variant && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: "var(--accent-sky-soft)",
                          color: "var(--accent-sky)",
                        }}
                      >
                        {model.variant}
                      </span>
                    )}
                    {model.isCustom && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: "var(--accent-amber-soft)",
                          color: "var(--accent-amber)",
                        }}
                      >
                        Custom
                      </span>
                    )}
                    {model.isPinnedHf && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: "var(--bg-surface-elevated)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        HF
                      </span>
                    )}
                  </div>

                  <div
                    className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <span style={{ color: "var(--text-secondary)" }}>
                      {model.creator}
                    </span>
                    {model.isOpenWeights && (
                      <span
                        className="rounded border px-1 py-px"
                        style={{ borderColor: "var(--border-hairline)" }}
                      >
                        Open
                      </span>
                    )}
                    {contextTokens !== null && (
                      <span
                        className="mono-tabular rounded px-1 py-px"
                        style={{ backgroundColor: "var(--bg-surface-elevated)" }}
                      >
                        {formatContextBadge(contextTokens)}
                      </span>
                    )}
                    {inputPrice !== null && (
                      <span
                        className="mono-tabular rounded px-1 py-px"
                        style={{ backgroundColor: "var(--bg-surface-elevated)" }}
                      >
                        {formatPriceBadge(inputPrice)}
                      </span>
                    )}
                    {scoreCount > 0 && (
                      <span
                        className="mono-tabular"
                        style={{ color: "var(--accent-emerald)" }}
                      >
                        {scoreCount} evals
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onTogglePool(model.id)}
                  aria-pressed={inPool}
                  className="inline-flex shrink-0 items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    backgroundColor: inPool
                      ? "var(--accent-emerald-soft)"
                      : "var(--bg-surface-elevated)",
                    borderColor: inPool
                      ? "var(--accent-emerald)"
                      : "var(--border-strong)",
                    color: inPool
                      ? "var(--accent-emerald)"
                      : "var(--text-primary)",
                  }}
                >
                  {inPool ? (
                    <>
                      <span>In Pool</span>
                      <Check className="h-3 w-3" />
                    </>
                  ) : (
                    <span>+ Pool</span>
                  )}
                </button>
              </div>
            );
          })
        )}

        {!showAllRows &&
          !hasActiveFilters &&
          filteredModels.length > INITIAL_RENDER_LIMIT && (
            <div className="p-2 text-center">
              <button
                type="button"
                onClick={() => setShowAllRows(true)}
                className="text-xs hover:underline"
                style={{ color: "var(--accent-sky)" }}
              >
                Show all {filteredModels.length} models
              </button>
            </div>
          )}
      </div>

      {/* Footer Action */}
      <div
        className="border-t p-3"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <button
          type="button"
          onClick={onOpenCustomModal}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
          style={{
            backgroundColor: "var(--bg-surface-elevated)",
            borderColor: "var(--border-strong)",
            color: "var(--text-primary)",
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>+ Custom Model</span>
        </button>
      </div>
    </aside>
  );
}
