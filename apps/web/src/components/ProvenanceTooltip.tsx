import type {
  MetricCell,
  MetricDefinition,
  MetricUnit,
  ScoreObservation,
  SyncSourceId,
} from "@model-compare/shared";
import { ExternalLink, GitBranch, Pencil, ShieldAlert } from "lucide-react";
import {
  type CSSProperties,
  type FocusEvent,
  type RefObject,
  useEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";

interface SourceMetadata {
  label: string;
  license?: string;
  fallbackUrl?: string;
}

const SOURCE_METADATA: Record<SyncSourceId, SourceMetadata> = {
  openrouter: {
    label: "OpenRouter",
    fallbackUrl: "https://openrouter.ai",
  },
  models_dev: {
    label: "Models.dev",
    fallbackUrl: "https://models.dev",
  },
  epoch_ai: {
    label: "Epoch AI",
    license: "CC-BY",
    fallbackUrl: "https://epoch.ai/benchmarks",
  },
  livebench: {
    label: "LiveBench",
    license: "CC-BY-4.0",
    fallbackUrl: "https://livebench.ai",
  },
  huggingface: {
    label: "Hugging Face",
    fallbackUrl:
      "https://huggingface.co/spaces/open-llm-leaderboard/open_llm_leaderboard",
  },
  artificial_analysis: {
    label: "Artificial Analysis",
    fallbackUrl: "https://artificialanalysis.ai",
  },
  user_custom: {
    label: "User Override",
  },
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

function computeFixedPosition(
  anchorEl: HTMLElement | null | undefined,
  align: "left" | "right",
  preferredPlacement: "bottom" | "top",
): { style: CSSProperties; resolvedPlacement: "bottom" | "top" } {
  if (!anchorEl || typeof window === "undefined") {
    return {
      style: { top: 8, left: 8 },
      resolvedPlacement: preferredPlacement,
    };
  }

  const rect = anchorEl.getBoundingClientRect();
  const viewportWidth = window.innerWidth || 1024;
  const viewportHeight = window.innerHeight || 768;
  const tooltipWidth = 288;
  const estimatedHeight = 240;

  let left = align === "right" ? rect.right - tooltipWidth : rect.left;
  left = Math.max(
    8,
    Math.min(left, Math.max(8, viewportWidth - tooltipWidth - 8)),
  );

  const spaceBelow = viewportHeight - rect.bottom;
  const spaceAbove = rect.top;
  const placeTop =
    preferredPlacement === "top"
      ? spaceAbove >= estimatedHeight || spaceAbove > spaceBelow
      : spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

  if (placeTop) {
    return {
      style: {
        left,
        bottom: Math.max(8, viewportHeight - rect.top),
      },
      resolvedPlacement: "top",
    };
  }

  return {
    style: {
      left,
      top: Math.max(0, Math.min(rect.bottom, Math.max(0, viewportHeight - 60))),
    },
    resolvedPlacement: "bottom",
  };
}

export interface ProvenanceTooltipProps {
  id?: string;
  modelName: string;
  metric: MetricDefinition;
  cell: MetricCell | undefined;
  anchorRef?: RefObject<HTMLElement | null>;
  tooltipRef?: RefObject<HTMLDivElement | null>;
  align?: "left" | "right";
  placement?: "bottom" | "top";
  onMouseEnter?: () => void;
  onMouseLeave?: (event: React.MouseEvent<HTMLDivElement>) => void;
  onBlur?: (event: FocusEvent<HTMLDivElement>) => void;
}

function ObservationItem({
  observation,
}: {
  observation: ScoreObservation;
}) {
  const sourceMeta = SOURCE_METADATA[observation.source];
  const sourceTitle = sourceMeta?.label ?? observation.source;
  const license = sourceMeta?.license;
  const explicitLink = observation.sourceUrl
    ? parseSafeExternalUrl(observation.sourceUrl)
    : null;
  const fallbackLink = sourceMeta?.fallbackUrl
    ? parseSafeExternalUrl(sourceMeta.fallbackUrl)
    : null;
  const safeLink = explicitLink ?? fallbackLink;

  return (
    <li
      className="rounded border px-2 py-1.5"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1">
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
          {license && (
            <span
              className="rounded px-1 py-0.5 text-[9px] font-medium"
              style={{
                backgroundColor: "var(--accent-emerald-soft)",
                color: "var(--accent-emerald)",
              }}
            >
              {license}
            </span>
          )}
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
 * Portaled fixed-position provenance popover displaying source attribution links,
 * license badges (CC-BY / CC-BY-4.0), raw evaluation score + unit, evaluation dates,
 * multi-host price range, and inheritance or user-override notes for a matrix cell.
 */
export function ProvenanceTooltip({
  id,
  modelName,
  metric,
  cell,
  anchorRef,
  tooltipRef,
  align = "left",
  placement = "bottom",
  onMouseEnter,
  onMouseLeave,
  onBlur,
}: ProvenanceTooltipProps) {
  const [position, setPosition] = useState(() =>
    computeFixedPosition(anchorRef?.current, align, placement),
  );

  useEffect(() => {
    const updatePosition = () => {
      setPosition(computeFixedPosition(anchorRef?.current, align, placement));
    };
    updatePosition();
    if (typeof window === "undefined") {
      return;
    }
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [anchorRef, align, placement]);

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

  const content = (
    <div
      id={id}
      ref={tooltipRef}
      role="tooltip"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onBlur={onBlur}
      style={position.style}
      className={`fixed z-50 w-72 ${
        position.resolvedPlacement === "top" ? "pb-1.5" : "pt-1.5"
      }`}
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

  if (typeof document === "undefined") {
    return content;
  }
  return createPortal(content, document.body);
}
