import type { CanonicalModel, PoolPreset } from "@model-compare/shared";
import {
  AlertCircle,
  BookmarkPlus,
  Pin,
  PinOff,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";

/**
 * 10-color accessible series palette shared between PoolTray chips and comparison charts.
 */
export const POOL_SERIES_COLORS = [
  "#38bdf8", // sky
  "#10b981", // emerald
  "#f59e0b", // amber
  "#a78bfa", // violet
  "#f43f5e", // rose
  "#2dd4bf", // teal
  "#fb923c", // orange
  "#60a5fa", // blue
  "#e879f9", // fuchsia
  "#84cc16", // lime
] as const;

export function getPoolSeriesColor(index: number): string {
  const len = POOL_SERIES_COLORS.length;
  return POOL_SERIES_COLORS[((index % len) + len) % len]!;
}

export interface PoolTrayProps {
  poolIds: readonly string[];
  models: readonly CanonicalModel[];
  baselineModelId: string | null;
  presets: readonly PoolPreset[];
  activePoolId?: string | null;
  onRemoveModel: (modelId: string) => void;
  onPinBaseline: (modelId: string | null) => void;
  onSelectPreset: (poolId: string) => void;
  onSavePreset: (name?: string) => void;
  onDeletePreset: (poolId: string) => void;
  onClearPool: () => void;
  onOpenCustomModel?: () => void;
}

/**
 * Sticky comparison pool tray with deterministic chart series chips,
 * unavailable-ID placeholders, baseline pinning, and pool preset management.
 */
export function PoolTray({
  poolIds,
  models,
  baselineModelId,
  presets,
  activePoolId = null,
  onRemoveModel,
  onPinBaseline,
  onSelectPreset,
  onSavePreset,
  onDeletePreset,
  onClearPool,
  onOpenCustomModel,
}: PoolTrayProps) {
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [presetName, setPresetName] = useState("");

  const modelById = useMemo(() => {
    const map = new Map<string, CanonicalModel>();
    for (const model of models) {
      map.set(model.id, model);
    }
    return map;
  }, [models]);

  const selectedPresetId = presets.some((p) => p.id === activePoolId)
    ? activePoolId
    : null;

  const handleSaveAsSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed) return;
    onSavePreset(trimmed);
    setPresetName("");
    setSaveAsOpen(false);
  };

  return (
    <section
      aria-label="Comparison Pool"
      className="sticky top-0 z-20 border-b px-4 py-2.5"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left: Pool Count + Optional Custom Model Action */}
        <div className="flex items-center gap-2">
          <span
            className="text-xs font-semibold tracking-tight"
            style={{ color: "var(--text-primary)" }}
          >
            Comparison Pool
          </span>
          <span
            className="mono-tabular rounded px-1.5 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              color: "var(--text-secondary)",
            }}
          >
            {poolIds.length}
          </span>
          {onOpenCustomModel && (
            <button
              type="button"
              onClick={onOpenCustomModel}
              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                backgroundColor: "var(--bg-surface-elevated)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-primary)",
              }}
            >
              <Plus className="h-3 w-3" />
              <span>Custom Model</span>
            </button>
          )}
        </div>

        {/* Right: Preset Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Load preset"
            value={selectedPresetId ?? ""}
            onChange={(event) => {
              const nextId = event.target.value;
              if (nextId) {
                onSelectPreset(nextId);
              }
            }}
            className="h-7 rounded border px-2 text-xs outline-none"
            style={{
              backgroundColor: "var(--bg-input)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          >
            <option value="">Select preset...</option>
            {presets.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onSavePreset()}
            disabled={poolIds.length === 0 && !activePoolId}
            className="inline-flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          >
            <Save className="h-3 w-3" />
            <span>Save</span>
          </button>

          <button
            type="button"
            onClick={() => setSaveAsOpen((prev) => !prev)}
            disabled={poolIds.length === 0}
            className="inline-flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          >
            <BookmarkPlus className="h-3 w-3" />
            <span>Save As</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (selectedPresetId) {
                onDeletePreset(selectedPresetId);
              }
            }}
            disabled={!selectedPresetId}
            className="inline-flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-secondary)",
            }}
          >
            <Trash2 className="h-3 w-3" />
            <span>Delete</span>
          </button>

          <button
            type="button"
            onClick={onClearPool}
            disabled={poolIds.length === 0}
            className="inline-flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-secondary)",
            }}
          >
            <span>Clear</span>
          </button>
        </div>
      </div>

      {/* Inline Save As Input */}
      {saveAsOpen && (
        <form
          onSubmit={handleSaveAsSubmit}
          className="mt-2 flex flex-wrap items-center gap-1.5"
        >
          <input
            type="text"
            value={presetName}
            onChange={(event) => setPresetName(event.target.value)}
            placeholder="Preset name..."
            autoFocus
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setSaveAsOpen(false);
                setPresetName("");
              }
            }}
            className="h-7 min-w-48 rounded border px-2 text-xs outline-none"
            style={{
              backgroundColor: "var(--bg-input)",
              borderColor: "var(--border-strong)",
              color: "var(--text-primary)",
            }}
          />
          <button
            type="submit"
            disabled={presetName.trim().length === 0}
            className="h-7 rounded border px-2.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-45"
            style={{
              backgroundColor: "var(--accent-emerald-soft)",
              borderColor: "var(--accent-emerald)",
              color: "var(--accent-emerald)",
            }}
          >
            Confirm Save
          </button>
          <button
            type="button"
            onClick={() => {
              setSaveAsOpen(false);
              setPresetName("");
            }}
            className="h-7 rounded border px-2 text-xs"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-secondary)",
            }}
          >
            Cancel
          </button>
        </form>
      )}

      {/* Selected Model Chips */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {poolIds.length === 0 ? (
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            No models in comparison pool — select models from the catalog.
          </p>
        ) : (
          poolIds.map((id, index) => {
            const model = modelById.get(id);
            const seriesColor = getPoolSeriesColor(index);

            if (!model) {
              return (
                <div
                  key={id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-dashed px-2 py-1 text-xs"
                  style={{
                    backgroundColor: "var(--accent-amber-soft)",
                    borderColor: "var(--accent-amber)",
                    color: "var(--text-primary)",
                  }}
                >
                  <AlertCircle
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: "var(--accent-amber)" }}
                  />
                  <span className="mono-tabular font-medium">{id}</span>
                  <span
                    className="text-[11px]"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    Unavailable (source offline / missing key)
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${id}`}
                    onClick={() => onRemoveModel(id)}
                    className="ml-0.5 rounded p-0.5 transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            }

            const isBaseline = baselineModelId === model.id;

            return (
              <div
                key={model.id}
                className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs"
                style={{
                  backgroundColor: isBaseline
                    ? "var(--accent-emerald-soft)"
                    : "var(--bg-surface-elevated)",
                  borderColor: isBaseline
                    ? "var(--accent-emerald)"
                    : "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: seriesColor }}
                  aria-hidden="true"
                />
                <span className="font-medium">{model.name}</span>
                {model.variant && (
                  <span
                    className="rounded px-1 text-[10px]"
                    style={{
                      backgroundColor: "var(--bg-surface)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    {model.variant}
                  </span>
                )}
                {model.isCustom && (
                  <span
                    className="rounded px-1 text-[10px]"
                    style={{
                      backgroundColor: "var(--accent-sky-soft)",
                      color: "var(--accent-sky)",
                    }}
                  >
                    Custom
                  </span>
                )}
                <button
                  type="button"
                  aria-pressed={isBaseline}
                  aria-label={
                    isBaseline
                      ? `Unpin ${model.name} baseline`
                      : `Pin ${model.name} as baseline`
                  }
                  title={
                    isBaseline
                      ? "Unpin baseline model"
                      : "Pin as comparison baseline"
                  }
                  onClick={() => onPinBaseline(isBaseline ? null : model.id)}
                  className="rounded p-0.5 transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{
                    color: isBaseline
                      ? "var(--accent-emerald)"
                      : "var(--text-muted)",
                  }}
                >
                  {isBaseline ? (
                    <PinOff className="h-3 w-3" />
                  ) : (
                    <Pin className="h-3 w-3" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${model.name}`}
                  onClick={() => onRemoveModel(model.id)}
                  className="rounded p-0.5 transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{ color: "var(--text-muted)" }}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
