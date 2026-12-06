import type { CanonicalModel, MetricDefinition } from "./schemas.js";

/**
 * Averages available normalized capability benchmark scores (`category !== "ops"`)
 * for a canonical model and reports how many capability metrics are covered.
 */
export function computeModelAverageNormalized(
  model: CanonicalModel,
  metrics: MetricDefinition[],
): { value: number | null; covered: number; total: number } {
  const capabilityMetrics = metrics.filter((metric) => metric.category !== "ops");
  const total = capabilityMetrics.length;

  let sum = 0;
  let covered = 0;

  for (const metric of capabilityMetrics) {
    const cell = model.metrics[metric.key];
    if (
      cell != null &&
      cell.normalized !== null &&
      Number.isFinite(cell.normalized)
    ) {
      sum += cell.normalized;
      covered += 1;
    }
  }

  return {
    value: covered === 0 ? null : sum / covered,
    covered,
    total,
  };
}
