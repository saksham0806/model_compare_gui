import type { CustomModel, CustomModelSpecs } from "@model-compare/shared";
import { X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import type { UpsertCustomModelInput } from "../lib/api.js";

export interface CustomModelModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (input: UpsertCustomModelInput) => Promise<void> | void;
  initialModel?: CustomModel | null;
}

function parseOptionalNumber(
  raw: string,
  fieldLabel: string,
): { value: number | undefined; error: string | null } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { value: undefined, error: null };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {
      value: undefined,
      error: `${fieldLabel} must be a valid non-negative number.`,
    };
  }
  return { value: parsed, error: null };
}

/**
 * Modal dialog for creating or editing a user-defined custom model entry.
 */
export function CustomModelModal({
  isOpen,
  onClose,
  onSubmit,
  initialModel = null,
}: CustomModelModalProps) {
  const [name, setName] = useState("");
  const [creator, setCreator] = useState("");
  const [variant, setVariant] = useState("");
  const [isOpenWeights, setIsOpenWeights] = useState(false);
  const [contextLength, setContextLength] = useState("");
  const [inputPricePer1M, setInputPricePer1M] = useState("");
  const [outputPricePer1M, setOutputPricePer1M] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName(initialModel?.name ?? "");
    setCreator(initialModel?.creator ?? "");
    setVariant(initialModel?.variant ?? "");
    setIsOpenWeights(initialModel?.isOpenWeights ?? false);
    setContextLength(
      initialModel?.specs.contextLength != null
        ? String(initialModel.specs.contextLength)
        : "",
    );
    setInputPricePer1M(
      initialModel?.specs.inputPricePer1M != null
        ? String(initialModel.specs.inputPricePer1M)
        : "",
    );
    setOutputPricePer1M(
      initialModel?.specs.outputPricePer1M != null
        ? String(initialModel.specs.outputPricePer1M)
        : "",
    );
    setError(null);
    setIsSubmitting(false);
  }, [isOpen, initialModel]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedCreator = creator.trim();
    if (!trimmedName || !trimmedCreator) {
      setError("Model name and creator are required.");
      return;
    }

    const ctxParsed = parseOptionalNumber(contextLength, "Context length");
    if (ctxParsed.error) {
      setError(ctxParsed.error);
      return;
    }
    const inputParsed = parseOptionalNumber(
      inputPricePer1M,
      "Input price per 1M",
    );
    if (inputParsed.error) {
      setError(inputParsed.error);
      return;
    }
    const outputParsed = parseOptionalNumber(
      outputPricePer1M,
      "Output price per 1M",
    );
    if (outputParsed.error) {
      setError(outputParsed.error);
      return;
    }

    const specs: CustomModelSpecs = {};
    if (ctxParsed.value !== undefined) specs.contextLength = ctxParsed.value;
    if (inputParsed.value !== undefined)
      specs.inputPricePer1M = inputParsed.value;
    if (outputParsed.value !== undefined)
      specs.outputPricePer1M = outputParsed.value;

    const payload: UpsertCustomModelInput = {
      ...(initialModel?.id ? { id: initialModel.id } : {}),
      name: trimmedName,
      creator: trimmedCreator,
      variant: variant.trim() || null,
      isOpenWeights,
      specs,
    };

    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit(payload);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save custom model.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="custom-model-modal-title"
        className="w-full max-w-md rounded-lg border p-5 shadow-xl"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-strong)",
          color: "var(--text-primary)",
        }}
      >
        <div className="flex items-center justify-between border-b pb-3">
          <h2 id="custom-model-modal-title" className="text-sm font-semibold">
            {initialModel ? "Edit Custom Model" : "Add Custom Model"}
          </h2>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="rounded p-1 transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="custom-model-name"
                className="mb-1 block text-xs font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                Model Name *
              </label>
              <input
                id="custom-model-name"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Acme-70B"
                className="h-8 w-full rounded border px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <div>
              <label
                htmlFor="custom-model-creator"
                className="mb-1 block text-xs font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                Creator *
              </label>
              <input
                id="custom-model-creator"
                type="text"
                value={creator}
                onChange={(event) => setCreator(event.target.value)}
                placeholder="e.g. Acme Labs"
                className="h-8 w-full rounded border px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="custom-model-variant"
                className="mb-1 block text-xs font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                Variant
              </label>
              <input
                id="custom-model-variant"
                type="text"
                value={variant}
                onChange={(event) => setVariant(event.target.value)}
                placeholder="e.g. high, reasoning"
                className="h-8 w-full rounded border px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <div className="flex items-end pb-1.5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={isOpenWeights}
                  onChange={(event) => setIsOpenWeights(event.target.checked)}
                  className="h-3.5 w-3.5 accent-emerald-500"
                />
                <span>Open weights</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="custom-model-context"
                className="mb-1 block text-xs font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                Context Length
              </label>
              <input
                id="custom-model-context"
                type="number"
                min="0"
                step="any"
                value={contextLength}
                onChange={(event) => setContextLength(event.target.value)}
                placeholder="128000"
                className="mono-tabular h-8 w-full rounded border px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <div>
              <label
                htmlFor="custom-model-input-price"
                className="mb-1 block text-xs font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                Input Price ($/1M)
              </label>
              <input
                id="custom-model-input-price"
                type="number"
                min="0"
                step="any"
                value={inputPricePer1M}
                onChange={(event) => setInputPricePer1M(event.target.value)}
                placeholder="1.50"
                className="mono-tabular h-8 w-full rounded border px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <div>
              <label
                htmlFor="custom-model-output-price"
                className="mb-1 block text-xs font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                Output Price ($/1M)
              </label>
              <input
                id="custom-model-output-price"
                type="number"
                min="0"
                step="any"
                value={outputPricePer1M}
                onChange={(event) => setOutputPricePer1M(event.target.value)}
                placeholder="6.00"
                className="mono-tabular h-8 w-full rounded border px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-input)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-primary)",
                }}
              />
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="rounded border px-2.5 py-1.5 text-xs"
              style={{
                backgroundColor: "var(--accent-rose-soft)",
                borderColor: "var(--accent-rose)",
                color: "var(--accent-rose)",
              }}
            >
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded border px-3 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                backgroundColor: "var(--bg-surface-elevated)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="h-8 rounded border px-3 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: "var(--accent-emerald-soft)",
                borderColor: "var(--accent-emerald)",
                color: "var(--accent-emerald)",
              }}
            >
              {isSubmitting
                ? "Saving..."
                : initialModel
                  ? "Save Model"
                  : "Create Model"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
