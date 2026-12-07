import { useMemo, useState } from "react";
import { CatalogSidebar } from "./components/CatalogSidebar.js";
import { HeaderBar } from "./components/HeaderBar.js";
import { useWorkbenchState } from "./hooks/useWorkbenchState.js";

/**
 * Root workbench shell wiring HeaderBar, collapsible CatalogSidebar,
 * and staged comparison pool summary before Matrix/Charts modules land.
 */
export function App() {
  const workbench = useWorkbenchState();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [drawerNotice, setDrawerNotice] = useState<string | null>(null);

  const modelsById = useMemo(
    () => new Map(workbench.models.map((model) => [model.id, model])),
    [workbench.models],
  );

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
        poolCount={workbench.poolIds.length}
        onToggleTheme={() => void workbench.toggleTheme()}
        onOpenSettings={() =>
          setDrawerNotice(
            "Sources & Settings drawer will open here once Task 11 completes.",
          )
        }
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <CatalogSidebar
          models={workbench.models}
          metrics={workbench.metrics}
          poolIds={workbench.poolIds}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
          onTogglePool={(modelId) => void workbench.togglePoolModel(modelId)}
          onSearchHf={workbench.searchHf}
          onImportHf={(result) => workbench.importHf(result)}
          onOpenCustomModal={() =>
            setDrawerNotice(
              "Custom Model modal will open here once Task 9 completes.",
            )
          }
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-y-auto p-6">
          {workbench.error && (
            <div
              className="mb-4 rounded-md border px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--accent-rose-soft)",
                borderColor: "var(--accent-rose)",
                color: "var(--accent-rose)",
              }}
            >
              {workbench.error}
            </div>
          )}

          {drawerNotice && (
            <div
              className="mb-4 flex items-center justify-between rounded-md border px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--bg-surface-elevated)",
                borderColor: "var(--border-strong)",
                color: "var(--text-secondary)",
              }}
            >
              <span>{drawerNotice}</span>
              <button
                type="button"
                onClick={() => setDrawerNotice(null)}
                className="ml-3 text-[11px] hover:underline"
                style={{ color: "var(--text-primary)" }}
              >
                Dismiss
              </button>
            </div>
          )}

          <section
            className="rounded-lg border p-5"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
            }}
          >
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2
                  className="text-sm font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  Active Comparison Pool
                </h2>
                <p
                  className="mt-1 text-xs"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {workbench.isLoading
                    ? "Loading catalog and sync sources..."
                    : `${workbench.models.length} models synced across ${workbench.metrics.length} metrics.`}
                </p>
              </div>
              <span
                className="mono-tabular rounded border px-2 py-1 text-xs"
                style={{
                  backgroundColor: "var(--bg-surface-elevated)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-secondary)",
                }}
              >
                {workbench.poolIds.length} staged
              </span>
            </div>

            {workbench.poolIds.length === 0 ? (
              <p
                className="mt-4 text-xs"
                style={{ color: "var(--text-muted)" }}
              >
                Select models from the catalog sidebar to start comparing.
              </p>
            ) : (
              <div className="mt-4 flex flex-wrap gap-2">
                {workbench.poolIds.map((id) => {
                  const model = modelsById.get(id);
                  return (
                    <div
                      key={id}
                      className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs"
                      style={{
                        backgroundColor: "var(--bg-surface-elevated)",
                        borderColor: "var(--border-hairline)",
                      }}
                    >
                      <span className="font-medium">
                        {model?.name ?? id}
                      </span>
                      {model?.creator && (
                        <span style={{ color: "var(--text-muted)" }}>
                          {model.creator}
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${model?.name ?? id}`}
                        onClick={() => void workbench.removePoolModel(id)}
                        className="ml-1 text-xs hover:opacity-80"
                        style={{ color: "var(--text-muted)" }}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}

export default App;
