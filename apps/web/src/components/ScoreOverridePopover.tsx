import type { CanonicalModel, MetricDefinition } from "@model-compare/shared";
import { RotateCcw, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import type { UpsertScoreOverrideInput } from "../lib/api.js";

export interface ScoreOverridePopoverProps {
  model: CanonicalModel;
  metric: MetricDefinition;
  onSave: (input: UpsertScoreOverrideInput) => Promise<void> | void;
  onClear: (modelId: string, metricKey: string) => Promise<void> | void;
  onClose: () => void;
}

/**
 * Inline popover for overriding or resetting a single model × metric score cell.
 */
export function ScoreOverridePopover({
  model,
  metric,
  onSave,
  onClear,
  onClose,
}: ScoreOverridePopoverProps) {
  const cell = model.metrics[metric.key];
  const isOverridden = Boolean(cell?.isOverridden);
  const existingOverride = cell?.observations.find((obs) => obs.isUserOverride);

  const [valueInput, setValueInput] = useState(() =>
    cell?.value !== null && cell?.value !== undefined ? String(cell.value) : "",
  );
  const [noteInput, setNoteInput] = useState(
    () => existingOverride?.note ?? "",
  );
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setValueInput(
      cell?.value !== null && cell?.value !== undefined
        ? String(cell.value)
        : "",
    );
    setNoteInput(existingOverride?.note ?? "");
    setError(null);
  }, [model.id, metric.key, cell?.value, existingOverride?.note]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = valueInput.trim();
    const parsed = Number(trimmed);
    if (!trimmed || !Number.isFinite(parsed)) {
      setError("Enter a valid numeric score.");
      return;
    }

    const trimmedNote = noteInput.trim();
    setIsSubmitting(true);
    setError(null);
    try {
      await onSave({
        modelId: model.id,
        metricKey: metric.key,
        value: parsed,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save score override.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClear = async () => {
    setIsSubmitting(true);
    setError(null);
    try {
      await onClear(model.id, metric.key);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to clear score override.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label={`Override ${metric.label} for ${model.name}`}
      className="w-72 rounded-lg border p-3.5 shadow-xl"
      style={{
        backgroundColor: "var(--bg-surface-elevated)",
        borderColor: "var(--border-strong)",
        color: "var(--text-primary)",
      }}
    >
      <div className="flex items-start justify-between gap-2 border-b pb-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold">{model.name}</p>
          <p
            className="truncate text-[11px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {metric.label} {metric.unit ? `(${metric.unit})` : ""}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close override popover"
          onClick={onClose}
          className="rounded p-0.5 transition-colors hover:bg-[var(--bg-surface-hover)]"
          style={{ color: "var(--text-muted)" }}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="mt-3 space-y-2.5">
        <div>
          <label
            htmlFor="override-score-value"
            className="mb-1 block text-[11px] font-medium"
            style={{ color: "var(--text-secondary)" }}
          >
            Override Score ({metric.unit})
          </label>
          <input
            id="override-score-value"
            type="number"
            step="any"
            value={valueInput}
            onChange={(event) => setValueInput(event.target.value)}
            autoFocus
            className="mono-tabular h-8 w-full rounded border px-2 text-xs outline-none"
            style={{
              backgroundColor: "var(--bg-input)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          />
        </div>

        <div>
          <label
            htmlFor="override-score-note"
            className="mb-1 block text-[11px] font-medium"
            style={{ color: "var(--text-secondary)" }}
          >
            Note (optional)
          </label>
          <input
            id="override-score-note"
            type="text"
            value={noteInput}
            onChange={(event) => setNoteInput(event.target.value)}
            placeholder="Source or eval notes"
            className="h-8 w-full rounded border px-2 text-xs outline-none"
            style={{
              backgroundColor: "var(--bg-input)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          />
        </div>

        {error && (
          <p
            role="alert"
            className="rounded border px-2 py-1 text-[11px]"
            style={{
              backgroundColor: "var(--accent-rose-soft)",
              borderColor: "var(--accent-rose)",
              color: "var(--accent-rose)",
            }}
          >
            {error}
          </p>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          {isOverridden ? (
            <button
              type="button"
              onClick={handleClear}
              disabled={isSubmitting}
              className="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
                color: "var(--accent-amber)",
              }}
            >
              <RotateCcw className="h-3 w-3" />
              <span>Clear Override</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="h-7 rounded border px-2 text-[11px]"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="h-7 rounded border px-2.5 text-[11px] font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: "var(--accent-emerald-soft)",
                borderColor: "var(--accent-emerald)",
                color: "var(--accent-emerald)",
              }}
            >
              {isSubmitting ? "Saving..." : "Save Override"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
