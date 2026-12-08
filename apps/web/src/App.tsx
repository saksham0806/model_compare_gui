import type { CanonicalModel, MetricDefinition } from "@model-compare/shared";
import { BarChart3, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import { CatalogSidebar } from "./components/CatalogSidebar.js";
import { ChartsPanel } from "./components/ChartsPanel.js";
import { ComparisonMatrix } from "./components/ComparisonMatrix.js";
import { CustomModelModal } from "./components/CustomModelModal.js";
import { HeaderBar } from "./components/HeaderBar.js";
import { getPoolSeriesColor, PoolTray } from "./components/PoolTray.js";
import { ScoreOverridePopover } from "./components/ScoreOverridePopover.js";
import { SourcesSettingsDrawer } from "./components/SourcesSettingsDrawer.js";
import { useWorkbenchState } from "./hooks/useWorkbenchState.js";
import {
  downloadTextFile,
  exportComparisonToCsv,
  exportComparisonToMarkdown,
} from "./lib/exportComparison.js";

type WorkspaceTab = "matrix" | "charts";

function buildExportFilename(
  poolName: string | undefined,
  extension: "csv" | "md",
): string {
  const slug = (poolName ?? "model-comparison")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "model-comparison"}.${extension}`;
}

/**
 * Root workbench application wiring HeaderBar, collapsible CatalogSidebar,
 * sticky PoolTray, Matrix/Charts tabs, ScoreOverridePopover, CustomModelModal,
 * and SourcesSettingsDrawer.
 */
export function App() {
  const workbench = useWorkbenchState();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("matrix");
  const [normalizedMode, setNormalizedMode] = useState(false);
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [overrideTarget, setOverrideTarget] = useState<{
    modelId: string;
    metricKey: string;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const modelsById = useMemo(
    () => new Map(workbench.models.map((model) => [model.id, model])),
    [workbench.models],
  );

  const metricsByKey = useMemo(
    () => new Map(workbench.metrics.map((metric) => [metric.key, metric])),
    [workbench.metrics],
  );

  const { resolvedPoolModels, unavailableModelIds, colorByModelId } =
    useMemo(() => {
      const resolved: CanonicalModel[] = [];
      const unavailable: string[] = [];
      const colors = new Map<string, string>();

      workbench.poolIds.forEach((id, index) => {
        colors.set(id, getPoolSeriesColor(index));
        const model = modelsById.get(id);
        if (model) {
          resolved.push(model);
        } else {
          unavailable.push(id);
        }
      });

      return {
        resolvedPoolModels: resolved,
        unavailableModelIds: unavailable,
        colorByModelId: colors,
      };
    }, [modelsById, workbench.poolIds]);

  const exportMetrics = useMemo<MetricDefinition[]>(() => {
    if (workbench.showSparse) {
      return workbench.metrics;
    }
    const minCoverage = resolvedPoolModels.length < 2 ? 1 : 2;
    return workbench.metrics.filter((metric) => {
      let covered = 0;
      for (const model of resolvedPoolModels) {
        const cell = model.metrics[metric.key];
        if (cell && cell.value !== null && Number.isFinite(cell.value)) {
          covered += 1;
        }
      }
      return covered >= minCoverage;
    });
  }, [resolvedPoolModels, workbench.metrics, workbench.showSparse]);

  const activePoolName = useMemo(
    () =>
      workbench.pools.find((pool) => pool.id === workbench.activePoolId)?.name,
    [workbench.activePoolId, workbench.pools],
  );

  const runAction = (action: () => Promise<unknown>) => {
    setActionError(null);
    void action().catch((err) => {
      setActionError(err instanceof Error ? err.message : "Action failed.");
    });
  };

  const handleRemoveModel = (modelId: string) => {
    runAction(() => workbench.removePoolModel(modelId));
  };

  const handleExportCsv = () => {
    if (resolvedPoolModels.length === 0) return;
    const csv = exportComparisonToCsv(resolvedPoolModels, exportMetrics);
    downloadTextFile(
      buildExportFilename(activePoolName, "csv"),
      csv,
      "text/csv;charset=utf-8",
    );
  };

  const handleExportMarkdown = () => {
    if (resolvedPoolModels.length === 0) return;
    const md = exportComparisonToMarkdown(resolvedPoolModels, exportMetrics);
    downloadTextFile(
      buildExportFilename(activePoolName, "md"),
      md,
      "text/markdown;charset=utf-8",
    );
  };

  const overrideModel = overrideTarget
    ? (modelsById.get(overrideTarget.modelId) ?? null)
    : null;
  const overrideMetric = overrideTarget
    ? (metricsByKey.get(overrideTarget.metricKey) ?? null)
    : null;

  const activeError = actionError ?? workbench.error;

  return (
    <div
      className="flex h-screen flex-col overflow-hidden"
      style={{
        backgroundColor: "var(--bg-canvas)",
        color: "var(--text-primary)",
      }}
    >
      <HeaderBar
        syncSources={workbench.syncSources}
        hasAaApiKey={workbench.settings.hasAaApiKey}
        theme={workbench.settings.theme}
        poolCount={resolvedPoolModels.length}
        onToggleTheme={() => runAction(() => workbench.toggleTheme())}
        onOpenSettings={() => setSettingsDrawerOpen(true)}
        onExportCsv={handleExportCsv}
        onExportMarkdown={handleExportMarkdown}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <CatalogSidebar
          models={workbench.models}
          metrics={workbench.metrics}
          poolIds={workbench.poolIds}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
          onTogglePool={(modelId) =>
            runAction(() => workbench.togglePoolModel(modelId))
          }
          onSearchHf={workbench.searchHf}
          onImportHf={(result) => workbench.importHf(result)}
          onOpenCustomModal={() => setCustomModalOpen(true)}
        />

        <main className="min-w-0 flex-1 overflow-y-auto">
          <PoolTray
            poolIds={workbench.poolIds}
            models={workbench.models}
            baselineModelId={workbench.baselineModelId}
            presets={workbench.pools}
            activePoolId={workbench.activePoolId}
            onRemoveModel={handleRemoveModel}
            onPinBaseline={(id) => runAction(() => workbench.pinBaseline(id))}
            onSelectPreset={(id) => runAction(() => workbench.selectPreset(id))}
            onSavePreset={(name) => runAction(() => workbench.savePreset(name))}
            onDeletePreset={(id) =>
              runAction(() => workbench.deletePreset(id))
            }
            onClearPool={() => runAction(() => workbench.clearPool())}
            onOpenCustomModel={() => setCustomModalOpen(true)}
          />

          <div className="space-y-4 p-5">
            {activeError && (
              <div
                role="alert"
                className="flex items-center justify-between rounded-md border px-3 py-2 text-xs"
                style={{
                  backgroundColor: "var(--accent-rose-soft)",
                  borderColor: "var(--accent-rose)",
                  color: "var(--accent-rose)",
                }}
              >
                <span>{activeError}</span>
                {actionError && (
                  <button
                    type="button"
                    onClick={() => setActionError(null)}
                    className="ml-3 text-[11px] hover:underline"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            )}

            {/* Workspace Tab Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Comparison workspace views"
                className="inline-flex rounded-lg border p-1"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-hairline)",
                }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "matrix"}
                  onClick={() => setActiveTab("matrix")}
                  className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor:
                      activeTab === "matrix"
                        ? "var(--bg-surface-elevated)"
                        : "transparent",
                    color:
                      activeTab === "matrix"
                        ? "var(--text-primary)"
                        : "var(--text-muted)",
                  }}
                >
                  <Table2 className="h-3.5 w-3.5" />
                  <span>Matrix</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "charts"}
                  onClick={() => setActiveTab("charts")}
                  className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor:
                      activeTab === "charts"
                        ? "var(--bg-surface-elevated)"
                        : "transparent",
                    color:
                      activeTab === "charts"
                        ? "var(--text-primary)"
                        : "var(--text-muted)",
                  }}
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  <span>Charts</span>
                </button>
              </div>

              <span
                className="mono-tabular text-xs"
                style={{ color: "var(--text-muted)" }}
              >
                {workbench.isLoading && workbench.models.length === 0
                  ? "Loading catalog and sync sources..."
                  : workbench.isSyncing
                    ? `Syncing live sources (${workbench.models.length} models loaded)...`
                    : `${workbench.models.length} models · ${workbench.metrics.length} metrics`}
              </span>
            </div>

            {workbench.isLoading && workbench.models.length === 0 ? (
              <div
                className="surface-panel rounded-lg px-6 py-12 text-center text-xs"
                style={{ color: "var(--text-secondary)" }}
              >
                Fetching live models and benchmarks from upstream sources...
              </div>
            ) : activeTab === "matrix" ? (
              <ComparisonMatrix
                models={resolvedPoolModels}
                metrics={workbench.metrics}
                baselineModelId={workbench.baselineModelId}
                showSparse={workbench.showSparse}
                normalizedMode={normalizedMode}
                unavailableModelIds={unavailableModelIds}
                colorByModelId={colorByModelId}
                onToggleSparse={workbench.setShowSparse}
                onToggleNormalized={setNormalizedMode}
                onRemoveModel={handleRemoveModel}
                onPatchScore={(modelId, metricKey) =>
                  setOverrideTarget({ modelId, metricKey })
                }
              />
            ) : (
              <ChartsPanel
                models={resolvedPoolModels}
                metrics={workbench.metrics}
                theme={workbench.settings.theme}
                colorByModelId={colorByModelId}
              />
            )}
          </div>
        </main>
      </div>

      <CustomModelModal
        isOpen={customModalOpen}
        onClose={() => setCustomModalOpen(false)}
        onSubmit={async (input) => {
          await workbench.upsertCustomModel(input, true);
        }}
      />

      {overrideModel && overrideMetric && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setOverrideTarget(null);
            }
          }}
        >
          <ScoreOverridePopover
            model={overrideModel}
            metric={overrideMetric}
            onSave={async (input) => {
              await workbench.upsertScoreOverride(input);
            }}
            onClear={(modelId, metricKey) =>
              workbench.deleteScoreOverride(modelId, metricKey)
            }
            onClose={() => setOverrideTarget(null)}
          />
        </div>
      )}

      <SourcesSettingsDrawer
        open={settingsDrawerOpen}
        sources={workbench.syncSources}
        settings={workbench.settings}
        isSyncing={workbench.isSyncing}
        onClose={() => setSettingsDrawerOpen(false)}
        onRetrySource={(sourceId) => workbench.refreshSync(sourceId)}
        onRetryAll={() => workbench.refreshSync()}
        onSaveSettings={(input) => workbench.updateSettings(input)}
      />
    </div>
  );
}

export default App;
