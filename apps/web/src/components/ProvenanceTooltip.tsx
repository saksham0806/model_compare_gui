import type {
  MetricCell,
  MetricDefinition,
  MetricUnit,
  ScoreObservation,
  SyncSourceId,
} from "@model-compare/shared";
import { ExternalLink, GitBranch, Pencil, ShieldAlert } from "lucide-react";

const SOURCE_LABELS: Record<SyncSourceId, string> = {
  openrouter: "OpenRouter",
  models_dev: "Models.dev",
  epoch_ai: "Epoch AI",
  livebench: "LiveBench",
  huggingface: "Hugging Face",
  artificial_analysis: "Artificial Analysis",
  user_custom: "User Override",
};

const UNIT_SHORT_LABELS: Record<MetricUnit, string> = {
  "%": "%",
  index: "index",
  elo: "Elo",
  usd_per_1m: "$/1M",
  tokens: "tokens",
  tok_per_s: "tok/s",
  seconds: "s",
};

/**
 * Format a USD per-1M-token amount with adaptive precision for sub-cent prices.
 */
export function formatUsdAmount(value: number): string {
  if (!Number.isFinite(value)) return "N/A";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs === 0) return "$0.00";
  if (abs >= 1) return `${sign}$${abs.toFixed(2)}`;
  const trimmed = abs.toFixed(4).replace(/0+$/, "");
  const [whole = "0", frac = ""] = trimmed.split(".");
  const paddedFrac = frac.length < 2 ? frac.padEnd(2, "0") : frac;
  return `${sign}$${whole}.${paddedFrac}`;
}

export function formatMetricUnitLabel(unit: MetricUnit): string {
  return UNIT_SHORT_LABELS[unit] ?? unit;
}

/**
 * Format a compact cell value for table display.
 */
export function formatCompactScore(value: number, unit: MetricUnit): string {
  if (!Number.isFinite(value)) return "N/A";
  switch (unit) {
    case "%":
      return `${value.toFixed(1)}%`;
    case "usd_per_1m":
      return formatUsdAmount(value);
    case "tokens": {
      if (Math.abs(value) >= 1_000_000) {
        return `${Number((value / 1_000_000).toFixed(2))}M`;
      }
      if (Math.abs(value) >= 1_000) {
        return `${Number((value / 1_000).toFixed(1))}k`;
      }
      return value.toLocaleString();
    }
    case "tok_per_s":
      return `${Number(value.toFixed(1))} t/s`;
    case "seconds":
      return `${value.toFixed(2)}s`;
    case "elo":
      return String(Math.round(value));
    case "index":
      return value.toFixed(1);
  }
}

/**
 * Format an exact raw observation score alongside its unit for provenance display.
 */
export function formatObservationScore(
  rawValue: number,
  unit: MetricUnit,
): string {
  if (!Number.isFinite(rawValue)) return "N/A";
  switch (unit) {
    case "%":
      return `${rawValue}%`;
    case "usd_per_1m":
      return `${formatUsdAmount(rawValue)} / 1M`;
    case "tokens":
      return `${rawValue.toLocaleString()} tokens`;
    case "tok_per_s":
      return `${rawValue} tok/s`;
    case "seconds":
      return `${rawValue} s`;
    case "index":
      return `${rawValue} index`;
    case "elo":
      return `${rawValue} elo`;
  }
}

function formatEvalDate(evaluatedAt: string): string {
  if (/^\d{4}-\d{2}-\d{2}/.test(evaluatedAt)) {
    return evaluatedAt.slice(0, 10);
  }
  return evaluatedAt;
}

function parseSafeExternalUrl(rawUrl: string): {
  href: string;
  label: string;
} | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return {
      href: rawUrl,
      label: parsed.hostname.replace(/^www\./, "") || rawUrl,
    };
  } catch {
    return null;
  }
}

export interface ProvenanceTooltipProps {
  modelName: string;
  metric: MetricDefinition;
  cell: MetricCell | undefined;
  align?: "left" | "right";
  placement?: "bottom" | "top";
}

function ObservationItem({
  observation,
}: {
  observation: ScoreObservation;
}) {
  const sourceTitle = SOURCE_LABELS[observation.source] ?? observation.source;
  const safeLink = observation.sourceUrl
    ? parseSafeExternalUrl(observation.sourceUrl)
    : null;

  return (
    <li
      className="rounded border px-2 py-1.5"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="truncate text-[11px] font-semibold"
            style={{ color: "var(--text-primary)" }}
          >
            {sourceTitle}
          </span>
          <span
            className="mono-tabular rounded px-1 py-0.5 text-[10px]"
            style={{
              backgroundColor: "var(--bg-surface-elevated)",
              color: "var(--text-muted)",
            }}
          >
            {observation.source}
          </span>
          {observation.isUserOverride && (
            <span
              className="rounded px-1 py-0.5 text-[10px] font-medium"
              style={{
                backgroundColor: "var(--accent-amber-soft)",
                color: "var(--accent-amber)",
              }}
            >
              Override
            </span>
          )}
        </div>
        <span
          className="mono-tabular shrink-0 text-[11px] font-semibold"
          style={{ color: "var(--text-primary)" }}
        >
          {formatObservationScore(observation.rawValue, observation.unit)}
        </span>
      </div>

      {(observation.evaluatedAt || safeLink) && (
        <div
          className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px]"
          style={{ color: "var(--text-secondary)" }}
        >
          {observation.evaluatedAt ? (
            <span className="mono-tabular">
              Evaluated {formatEvalDate(observation.evaluatedAt)}
            </span>
          ) : (
            <span />
          )}
          {safeLink && (
            <a
              href={safeLink.href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium hover:underline"
              style={{ color: "var(--accent-sky)" }}
            >
              <span>{safeLink.label}</span>
              <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
            </a>
          )}
        </div>
      )}

      {observation.note && (
        <p
          className="mt-1 text-[10px] leading-snug"
          style={{ color: "var(--text-secondary)" }}
        >
          {observation.note}
        </p>
      )}
    </li>
  );
}

/**
 * Floating provenance popover displaying source attribution links,
 * raw evaluation score + unit, evaluation dates, multi-host price range,
 * and inheritance or user-override notes for a matrix cell.
 */
export function ProvenanceTooltip({
  modelName,
  metric,
  cell,
  align = "left",
  placement = "bottom",
}: ProvenanceTooltipProps) {
  const observations = cell?.observations ?? [];
  const hasRawValue =
    cell !== undefined && cell.value !== null && Number.isFinite(cell.value);
  const hasNormalizedValue =
    cell !== undefined &&
    cell.normalized !== null &&
    Number.isFinite(cell.normalized);

  const hasInheritedNote = observations.some((obs) =>
    obs.note?.toLowerCase().includes("inherit"),
  );
  const hasOverrideObs = observations.some((obs) => obs.isUserOverride);

  const positionClasses = [
    align === "right" ? "right-0" : "left-0",
    placement === "top" ? "bottom-full pb-1.5" : "top-full pt-1.5",
  ].join(" ");

  return (
    <div
      role="tooltip"
      className={`absolute z-40 w-72 ${positionClasses}`}
    >
      <div
        className="rounded-lg border p-2.5 shadow-xl"
        style={{
          backgroundColor: "var(--bg-surface-elevated)",
          borderColor: "var(--border-strong)",
          color: "var(--text-primary)",
        }}
      >
        <div
          className="flex items-start justify-between gap-2 border-b pb-1.5"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="min-w-0">
            <p className="truncate text-[11px] font-semibold">{modelName}</p>
            <p
              className="truncate text-[10px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {metric.label}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {cell?.isOverridden && (
              <span
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor: "var(--accent-amber-soft)",
                  color: "var(--accent-amber)",
                }}
              >
                <Pencil className="h-2.5 w-2.5" aria-hidden="true" />
                Edited
              </span>
            )}
            {cell?.isInherited && (
              <span
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor: "var(--accent-sky-soft)",
                  color: "var(--accent-sky)",
                }}
              >
                <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                Inherited
              </span>
            )}
          </div>
        </div>

        <div className="mt-2 space-y-2">
          {hasRawValue ? (
            <div
              className="flex items-center justify-between gap-2 text-[11px]"
              style={{ color: "var(--text-secondary)" }}
            >
              <span>
                Raw:{" "}
                <strong
                  className="mono-tabular font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  {formatObservationScore(cell.value!, metric.unit)}
                </strong>
              </span>
              {hasNormalizedValue && (
                <span className="mono-tabular">
                  Norm: {cell.normalized!.toFixed(1)}/100
                </span>
              )}
            </div>
          ) : (
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              No score recorded for this metric.
            </p>
          )}

          {cell?.priceRange && (
            <div
              className="rounded border px-2 py-1 text-[11px]"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              Multi-host range:{" "}
              <span
                className="mono-tabular font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                {formatUsdAmount(cell.priceRange.min)} –{" "}
                {formatUsdAmount(cell.priceRange.max)}
              </span>{" "}
              / 1M
            </div>
          )}

          {cell?.isInherited && !hasInheritedNote && (
            <div
              className="flex items-center gap-1.5 rounded border px-2 py-1 text-[10px]"
              style={{
                backgroundColor: "var(--accent-sky-soft)",
                borderColor: "var(--accent-sky)",
                color: "var(--accent-sky)",
              }}
            >
              <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Inherited from parent model family</span>
            </div>
          )}

          {cell?.isOverridden && !hasOverrideObs && (
            <div
              className="flex items-center gap-1.5 rounded border px-2 py-1 text-[10px]"
              style={{
                backgroundColor: "var(--accent-amber-soft)",
                borderColor: "var(--accent-amber)",
                color: "var(--accent-amber)",
              }}
            >
              <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>User score override active</span>
            </div>
          )}

          {observations.length > 0 ? (
            <ul className="space-y-1.5">
              {observations.slice(0, 4).map((obs, index) => (
                <ObservationItem
                  key={`${obs.source}-${obs.evaluatedAt ?? "na"}-${index}`}
                  observation={obs}
                />
              ))}
              {observations.length > 4 && (
                <li
                  className="text-[10px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  +{observations.length - 4} more observations
                </li>
              )}
            </ul>
          ) : (
            hasRawValue && (
              <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>
                No external provenance observations recorded.
              </p>
            )
          )}

          <p
            className="border-t pt-1 text-[10px]"
            style={{
              borderColor: "var(--border-hairline)",
              color: "var(--text-muted)",
            }}
          >
            Click cell to override or annotate score.
          </p>
        </div>
      </div>
    </div>
  );
}
