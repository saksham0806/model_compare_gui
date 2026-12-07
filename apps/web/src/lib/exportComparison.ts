import type { CanonicalModel, MetricDefinition } from "@model-compare/shared";

function formatModelColumnHeader(model: CanonicalModel): string {
  return model.variant ? `${model.name} (${model.variant})` : model.name;
}

function formatMetricRowLabel(metric: MetricDefinition): string {
  return metric.unit ? `${metric.label} (${metric.unit})` : metric.label;
}

function getRawScoreText(model: CanonicalModel, metricKey: string): string {
  const cell = model.metrics[metricKey];
  if (
    cell !== undefined &&
    cell.value !== null &&
    Number.isFinite(cell.value)
  ) {
    return String(cell.value);
  }
  return "N/A";
}

function escapeCsvCell(rawValue: string): string {
  let value = rawValue;
  if (
    /^[=+@\t\r]/.test(value) ||
    (value.startsWith("-") && !Number.isFinite(Number(value)))
  ) {
    value = `'${value}`;
  }
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function escapeMarkdownCell(rawValue: string): string {
  return rawValue.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
}

/**
 * Serializes the active comparison models and visible metrics to RFC 4180 CSV.
 * Missing metric values are emitted as literal `"N/A"`.
 */
export function exportComparisonToCsv(
  models: readonly CanonicalModel[],
  metrics: readonly MetricDefinition[],
): string {
  const header = ["Metric", ...models.map(formatModelColumnHeader)]
    .map(escapeCsvCell)
    .join(",");

  const rows = metrics.map((metric) => {
    const rowCells = [
      formatMetricRowLabel(metric),
      ...models.map((model) => getRawScoreText(model, metric.key)),
    ];
    return rowCells.map(escapeCsvCell).join(",");
  });

  return [header, ...rows].join("\n");
}

/**
 * Serializes the active comparison models and visible metrics to a GitHub-flavored Markdown table.
 * Missing metric values are emitted as literal `"N/A"`.
 */
export function exportComparisonToMarkdown(
  models: readonly CanonicalModel[],
  metrics: readonly MetricDefinition[],
): string {
  const headerCells = ["Metric", ...models.map(formatModelColumnHeader)].map(
    escapeMarkdownCell,
  );
  const separatorCells = headerCells.map(() => "---");

  const rows = metrics.map((metric) => {
    const cells = [
      formatMetricRowLabel(metric),
      ...models.map((model) => getRawScoreText(model, metric.key)),
    ].map(escapeMarkdownCell);
    return `| ${cells.join(" | ")} |`;
  });

  return [
    `| ${headerCells.join(" | ")} |`,
    `| ${separatorCells.join(" | ")} |`,
    ...rows,
  ].join("\n");
}

/**
 * Triggers a client-side file download for generated text exports.
 */
export function downloadTextFile(
  filename: string,
  content: string,
  mimeType: string,
): void {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);
}
