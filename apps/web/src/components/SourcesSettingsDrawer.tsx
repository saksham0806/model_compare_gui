import type {
  PublicSettings,
  SyncSourceId,
  SyncSourceStatus,
  ThemeMode,
} from "@model-compare/shared";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import type { UpdateSettingsInput } from "../lib/api.js";

const SOURCE_DETAILS: Partial<
  Record<SyncSourceId, { license?: string; fallbackUrl?: string }>
> = {
  openrouter: { fallbackUrl: "https://openrouter.ai" },
  models_dev: { fallbackUrl: "https://models.dev" },
  epoch_ai: { license: "CC-BY", fallbackUrl: "https://epoch.ai/benchmarks" },
  livebench: { license: "CC-BY-4.0", fallbackUrl: "https://livebench.ai" },
  huggingface: {
    fallbackUrl:
      "https://huggingface.co/spaces/open-llm-leaderboard/open_llm_leaderboard",
  },
  artificial_analysis: { fallbackUrl: "https://artificialanalysis.ai" },
};

function parseSafeExternalUrl(rawUrl: string | undefined): {
  href: string;
  label: string;
} | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const host = parsed.hostname.replace(/^www\./, "");
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return {
      href: rawUrl,
      label: `${host}${path}`,
    };
  } catch {
    return null;
  }
}

function formatSyncTimestamp(iso: string | null | undefined): string {
  if (!iso) return "Not yet synced";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export interface SourcesSettingsDrawerProps {
  open: boolean;
  sources: readonly SyncSourceStatus[];
  settings: PublicSettings;
  isSyncing?: boolean;
  onClose: () => void;
  onRetrySource: (sourceId: SyncSourceId) => Promise<void> | void;
  onRetryAll?: () => Promise<void> | void;
  onSaveSettings: (input: UpdateSettingsInput) => Promise<unknown> | void;
}

/**
 * Slide-over diagnostics and configuration drawer displaying per-source sync status,
 * single-source Retry triggers, CC-BY / CC-BY-4.0 attribution links, and masked
 * Artificial Analysis free API key management.
 */
export function SourcesSettingsDrawer({
  open,
  sources,
  settings,
  isSyncing = false,
  onClose,
  onRetrySource,
  onRetryAll,
  onSaveSettings,
}: SourcesSettingsDrawerProps) {
  const [aaKeyInput, setAaKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [retryingAll, setRetryingAll] = useState(false);
  const [retryingSourceId, setRetryingSourceId] = useState<SyncSourceId | null>(
    null,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setActionError(null);
    setStatusMessage(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const handleSaveKey = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = aaKeyInput.trim();
    if (!trimmed) return;
    setSavingKey(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      await onSaveSettings({ aaApiKey: trimmed });
      setAaKeyInput("");
      setStatusMessage("Artificial Analysis API key saved and sync triggered.");
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to save API key.",
      );
    } finally {
      setSavingKey(false);
    }
  };

  const handleClearKey = async () => {
    setSavingKey(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      await onSaveSettings({ aaApiKey: "" });
      setAaKeyInput("");
      setStatusMessage("Artificial Analysis API key cleared.");
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to clear API key.",
      );
    } finally {
      setSavingKey(false);
    }
  };

  const handleRetrySingle = async (sourceId: SyncSourceId) => {
    setRetryingSourceId(sourceId);
    setActionError(null);
    try {
      await onRetrySource(sourceId);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : `Failed to retry ${sourceId}.`,
      );
    } finally {
      setRetryingSourceId(null);
    }
  };

  const handleRetryAllClick = async () => {
    if (!onRetryAll) return;
    setRetryingAll(true);
    setActionError(null);
    try {
      await onRetryAll();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to refresh sources.",
      );
    } finally {
      setRetryingAll(false);
    }
  };

  const handlePreferenceUpdate = async (patch: UpdateSettingsInput) => {
    setActionError(null);
    try {
      await onSaveSettings(patch);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to update settings.",
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Sources and Settings"
        className="flex h-full w-full max-w-lg flex-col border-l shadow-2xl"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-strong)",
          color: "var(--text-primary)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div>
            <h2 className="text-sm font-semibold">Sources &amp; Settings</h2>
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              Live upstream sync diagnostics, attributions, and local settings
            </p>
          </div>
          <button
            type="button"
            aria-label="Close Sources and Settings"
            onClick={onClose}
            className="rounded p-1 transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
          {actionError && (
            <div
              role="alert"
              className="rounded-md border px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--accent-rose-soft)",
                borderColor: "var(--accent-rose)",
                color: "var(--accent-rose)",
              }}
            >
              {actionError}
            </div>
          )}

          {statusMessage && (
            <div
              role="status"
              className="rounded-md border px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--accent-emerald-soft)",
                borderColor: "var(--accent-emerald)",
                color: "var(--accent-emerald)",
              }}
            >
              {statusMessage}
            </div>
          )}

          {/* Artificial Analysis Key Form */}
          {import.meta.env.VITE_PUBLIC_WORKBENCH !== "1" && <section
            className="rounded-lg border p-4"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              borderColor: "var(--border-hairline)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound
                  className="h-4 w-4"
                  style={{ color: "var(--accent-sky)" }}
                />
                <h3 className="text-xs font-semibold">
                  Artificial Analysis API Key (Optional)
                </h3>
              </div>
              {settings.hasAaApiKey ? (
                <span
                  className="mono-tabular rounded px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: "var(--accent-emerald-soft)",
                    color: "var(--accent-emerald)",
                  }}
                >
                  Configured ({settings.aaApiKeyMasked ?? "masked"})
                </span>
              ) : (
                <span
                  className="rounded px-2 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    color: "var(--text-muted)",
                  }}
                >
                  Not configured
                </span>
              )}
            </div>

            <p
              className="mt-1.5 text-[11px] leading-relaxed"
              style={{ color: "var(--text-secondary)" }}
            >
              Adds Intelligence, Coding &amp; Math indexes, output speed (tok/s),
              and TTFT latency. Stored locally in{" "}
              <code className="mono-tabular">.data/user-state.json</code> and
              sent only to <code className="mono-tabular">artificialanalysis.ai</code>.
            </p>

            <form onSubmit={handleSaveKey} className="mt-3 flex gap-2">
              <input
                type="password"
                value={aaKeyInput}
                onChange={(event) => setAaKeyInput(event.target.value)}
                aria-label="Artificial Analysis API Key"
                placeholder={
                  settings.hasAaApiKey
                    ? "Replace existing key..."
                    : "Paste free x-api-key..."
                }
                className="mono-tabular h-8 min-w-0 flex-1 rounded border px-2.5 text-xs outline-none focus:border-[var(--accent-sky)]"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              />
              <button
                type="submit"
                disabled={savingKey || aaKeyInput.trim().length === 0}
                className="h-8 shrink-0 rounded border px-3 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-45"
                style={{
                  backgroundColor: "var(--accent-emerald-soft)",
                  borderColor: "var(--accent-emerald)",
                  color: "var(--accent-emerald)",
                }}
              >
                {savingKey ? "Saving..." : "Save Key"}
              </button>
              <button
                type="button"
                onClick={() => void handleClearKey()}
                disabled={savingKey || !settings.hasAaApiKey}
                className="h-8 shrink-0 rounded border px-2.5 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-secondary)",
                }}
              >
                Clear Key
              </button>
            </form>
          </section>}

          {/* Per-Source Sync Diagnostics */}
          <section aria-label="Upstream Sync Sources" className="space-y-3">
            <div className="flex items-center justify-between">
              <h3
                className="text-xs font-semibold tracking-wider uppercase"
                style={{ color: "var(--text-secondary)" }}
              >
                Sync Sources &amp; Attributions
              </h3>
              {onRetryAll && (
                <button
                  type="button"
                  onClick={() => void handleRetryAllClick()}
                  disabled={retryingAll || isSyncing}
                  className="inline-flex h-7 items-center gap-1.5 rounded border px-2.5 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--bg-surface-elevated)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-primary)",
                  }}
                >
                  <RefreshCw
                    className={`h-3 w-3 ${retryingAll || isSyncing ? "animate-spin" : ""}`}
                  />
                  <span>Sync All</span>
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              {sources.filter((source) =>
                import.meta.env.VITE_PUBLIC_WORKBENCH !== "1" || source.id !== "artificial_analysis"
              ).map((source) => {
                const details = SOURCE_DETAILS[source.id];
                const safeLink =
                  parseSafeExternalUrl(source.attributionUrl) ??
                  parseSafeExternalUrl(details?.fallbackUrl);
                const isBusy =
                  source.state === "syncing" || retryingSourceId === source.id;
                const isUnconfiguredAa =
                  source.id === "artificial_analysis" &&
                  !settings.hasAaApiKey &&
                  source.state === "pending";

                const stateStyle =
                  source.state === "ready"
                    ? {
                        bg: "var(--accent-emerald-soft)",
                        color: "var(--accent-emerald)",
                        label: "Ready",
                      }
                    : source.state === "error"
                      ? {
                          bg: "var(--accent-rose-soft)",
                          color: "var(--accent-rose)",
                          label: "Error",
                        }
                      : source.state === "syncing"
                        ? {
                            bg: "var(--accent-sky-soft)",
                            color: "var(--accent-sky)",
                            label: "Syncing",
                          }
                        : {
                            bg: "var(--bg-surface)",
                            color: "var(--text-muted)",
                            label: isUnconfiguredAa ? "Optional" : "Pending",
                          };

                return (
                  <div
                    key={source.id}
                    className="rounded-lg border p-3"
                    style={{
                      backgroundColor: "var(--bg-surface-elevated)",
                      borderColor:
                        source.state === "error"
                          ? "var(--accent-rose)"
                          : "var(--border-hairline)",
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold">
                            {source.label}
                          </span>
                          <span
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: stateStyle.bg,
                              color: stateStyle.color,
                            }}
                          >
                            {source.state === "ready" && (
                              <CheckCircle2 className="h-2.5 w-2.5" />
                            )}
                            {source.state === "error" && (
                              <AlertTriangle className="h-2.5 w-2.5" />
                            )}
                            {source.state === "syncing" && (
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            )}
                            {source.state === "pending" && (
                              <Clock className="h-2.5 w-2.5" />
                            )}
                            <span>{stateStyle.label}</span>
                          </span>
                          {details?.license && (
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: "var(--accent-emerald-soft)",
                                color: "var(--accent-emerald)",
                              }}
                            >
                              {details.license}
                            </span>
                          )}
                        </div>

                        <div
                          className="mono-tabular mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          <span>{source.modelCount} models</span>
                          <span>{source.benchmarkCount} benchmarks</span>
                          <span style={{ color: "var(--text-muted)" }}>
                            {formatSyncTimestamp(source.lastSyncedAt)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        aria-label={`Retry ${source.label}`}
                        disabled={isBusy}
                        onClick={() => void handleRetrySingle(source.id)}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                        style={{
                          backgroundColor: "var(--bg-surface)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-primary)",
                        }}
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${isBusy ? "animate-spin" : ""}`}
                        />
                        <span>Retry</span>
                      </button>
                    </div>

                    {source.error && (
                      <p
                        className="mt-2 rounded border px-2 py-1 text-[11px]"
                        style={{
                          backgroundColor: "var(--accent-rose-soft)",
                          borderColor: "var(--accent-rose)",
                          color: "var(--accent-rose)",
                        }}
                      >
                        {source.error}
                      </p>
                    )}

                    {safeLink && (
                      <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                        <a
                          href={safeLink.href}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-w-0 items-center gap-1 truncate font-medium hover:underline"
                          style={{ color: "var(--accent-sky)" }}
                        >
                          <span className="truncate">{safeLink.label}</span>
                          <ExternalLink
                            className="h-3 w-3 shrink-0"
                            aria-hidden="true"
                          />
                        </a>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {sources.length === 0 && (
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                Waiting for upstream sync status...
              </p>
            )}
          </section>

          {/* Preferences */}
          <section
            aria-label="Workbench Preferences"
            className="space-y-3 rounded-lg border p-4"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              borderColor: "var(--border-hairline)",
            }}
          >
            <h3 className="text-xs font-semibold">Workbench Preferences</h3>

            <label className="flex cursor-pointer items-center justify-between gap-3 text-xs">
              <span style={{ color: "var(--text-secondary)" }}>
                Show sparse metrics (&lt;2 pool models) by default
              </span>
              <input
                type="checkbox"
                checked={settings.defaultShowSparse}
                onChange={(event) =>
                  void handlePreferenceUpdate({
                    defaultShowSparse: event.target.checked,
                  })
                }
                className="h-3.5 w-3.5 accent-[var(--accent-emerald)]"
              />
            </label>

            <div className="flex items-center justify-between gap-3 text-xs">
              <span style={{ color: "var(--text-secondary)" }}>Theme</span>
              <div
                role="group"
                aria-label="Theme preference"
                className="inline-flex rounded-md border p-0.5"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                }}
              >
                {(["dark", "light"] as const satisfies readonly ThemeMode[]).map(
                  (mode) => {
                    const active = settings.theme === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          void handlePreferenceUpdate({ theme: mode })
                        }
                        className="rounded px-2.5 py-0.5 text-xs font-medium capitalize transition-colors"
                        style={{
                          backgroundColor: active
                            ? "var(--bg-surface-elevated)"
                            : "transparent",
                          color: active
                            ? "var(--text-primary)"
                            : "var(--text-muted)",
                        }}
                      >
                        {mode}
                      </button>
                    );
                  },
                )}
              </div>
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
