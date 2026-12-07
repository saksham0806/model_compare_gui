import type { SyncSourceStatus, ThemeMode } from "@model-compare/shared";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  Moon,
  Settings,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface HeaderBarProps {
  syncSources: readonly SyncSourceStatus[];
  hasAaApiKey: boolean;
  theme: ThemeMode;
  poolCount?: number;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onExportCsv?: () => void;
  onExportMarkdown?: () => void;
}

interface SyncSummary {
  label: string;
  tone: "live" | "syncing" | "error";
}

function summarizeSyncSources(
  syncSources: readonly SyncSourceStatus[],
  hasAaApiKey: boolean,
): SyncSummary {
  const activeSources = syncSources.filter(
    (source) =>
      source.id !== "artificial_analysis" ||
      hasAaApiKey ||
      source.state !== "pending",
  );

  if (activeSources.length === 0) {
    return { label: "Syncing...", tone: "syncing" };
  }

  const total = activeSources.length;
  const readyCount = activeSources.filter((s) => s.state === "ready").length;
  const errorCount = activeSources.filter((s) => s.state === "error").length;
  const inProgressCount = activeSources.filter(
    (s) => s.state === "syncing" || s.state === "pending",
  ).length;

  if (inProgressCount > 0) {
    return {
      label: `Syncing ${readyCount}/${total}...`,
      tone: "syncing",
    };
  }
  if (errorCount > 0) {
    return {
      label: `${readyCount}/${total} Live · ${errorCount} ${errorCount === 1 ? "Error" : "Errors"}`,
      tone: "error",
    };
  }
  return {
    label: `${readyCount}/${total} Sources Live`,
    tone: "live",
  };
}

/**
 * Top workbench header containing brand identity, live per-source sync pill,
 * theme toggle, export dropdown menu, and Sources & Settings drawer trigger.
 */
export function HeaderBar({
  syncSources,
  hasAaApiKey,
  theme,
  poolCount = 0,
  onToggleTheme,
  onOpenSettings,
  onExportCsv,
  onExportMarkdown,
}: HeaderBarProps) {
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [exportMenuOpen]);

  const summary = summarizeSyncSources(syncSources, hasAaApiKey);

  const pillStyles =
    summary.tone === "live"
      ? {
          bg: "var(--accent-emerald-soft)",
          border: "var(--accent-emerald)",
          text: "var(--accent-emerald)",
        }
      : summary.tone === "error"
        ? {
            bg: "var(--accent-amber-soft)",
            border: "var(--accent-amber)",
            text: "var(--accent-amber)",
          }
        : {
            bg: "var(--accent-sky-soft)",
            border: "var(--accent-sky)",
            text: "var(--accent-sky)",
          };

  return (
    <header
      className="flex h-12 shrink-0 items-center justify-between border-b px-4"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      {/* Brand Title */}
      <div className="flex items-center gap-2.5">
        <div
          className="flex h-7 w-7 items-center justify-center rounded-md border"
          style={{
            backgroundColor: "var(--bg-surface-elevated)",
            borderColor: "var(--border-strong)",
            color: "var(--accent-emerald)",
          }}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
        </div>
        <div className="flex items-baseline gap-2">
          <h1
            className="text-sm font-semibold tracking-tight"
            style={{ color: "var(--text-primary)" }}
          >
            Model Compare
          </h1>
          <span
            className="hidden text-[11px] sm:inline"
            style={{ color: "var(--text-muted)" }}
          >
            LLM Benchmark Workbench
          </span>
        </div>
      </div>

      {/* Right Controls */}
      <div className="flex items-center gap-2">
        {/* Live Sync Status Pill */}
        <button
          type="button"
          onClick={onOpenSettings}
          title="Inspect per-source sync diagnostics"
          className="mono-tabular inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-opacity hover:opacity-90"
          style={{
            backgroundColor: pillStyles.bg,
            borderColor: pillStyles.border,
            color: pillStyles.text,
          }}
        >
          {summary.tone === "syncing" && (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          )}
          {summary.tone === "live" && <CheckCircle2 className="h-3.5 w-3.5" />}
          {summary.tone === "error" && (
            <AlertTriangle className="h-3.5 w-3.5" />
          )}
          <span>{summary.label}</span>
        </button>

        {/* Export Menu */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setExportMenuOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={exportMenuOpen}
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export</span>
          </button>

          {exportMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 z-30 mt-1.5 w-44 rounded-md border py-1 shadow-lg"
              style={{
                backgroundColor: "var(--bg-surface-elevated)",
                borderColor: "var(--border-strong)",
              }}
            >
              <button
                type="button"
                role="menuitem"
                disabled={!onExportCsv || poolCount === 0}
                onClick={() => {
                  setExportMenuOpen(false);
                  onExportCsv?.();
                }}
                className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
                style={{ color: "var(--text-primary)" }}
              >
                <span>Export CSV</span>
                <span
                  className="mono-tabular text-[10px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  .csv
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!onExportMarkdown || poolCount === 0}
                onClick={() => {
                  setExportMenuOpen(false);
                  onExportMarkdown?.();
                }}
                className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
                style={{ color: "var(--text-primary)" }}
              >
                <span>Export Markdown</span>
                <span
                  className="mono-tabular text-[10px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  .md
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Theme Toggle */}
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
          title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
          className="flex h-7 w-7 items-center justify-center rounded-md border transition-colors hover:bg-[var(--bg-surface-hover)]"
          style={{
            backgroundColor: "var(--bg-surface-elevated)",
            borderColor: "var(--border-hairline)",
            color: "var(--text-secondary)",
          }}
        >
          {theme === "dark" ? (
            <Sun className="h-3.5 w-3.5" />
          ) : (
            <Moon className="h-3.5 w-3.5" />
          )}
        </button>

        {/* Sources & Settings Drawer Trigger */}
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open Sources and Settings"
          title="Sources & Settings"
          className="flex h-7 w-7 items-center justify-center rounded-md border transition-colors hover:bg-[var(--bg-surface-hover)]"
          style={{
            backgroundColor: "var(--bg-surface-elevated)",
            borderColor: "var(--border-hairline)",
            color: "var(--text-secondary)",
          }}
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
