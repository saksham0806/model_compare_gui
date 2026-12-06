import {
  type CanonicalModel,
  computeModelAverageNormalized,
  type MetricCell,
  type MetricDefinition,
} from "@model-compare/shared";
import { METRIC_REGISTRY } from "./metricRegistry.js";

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function roundNormalized(value: number): number {
  const clamped = Math.min(100, Math.max(0, value));
  return Math.round(clamped * 1_000_000) / 1_000_000;
}

function cloneCell(cell: MetricCell): MetricCell {
  return {
    ...cell,
    ...(cell.priceRange ? { priceRange: { ...cell.priceRange } } : {}),
    observations: cell.observations.map((obs) => ({ ...obs })),
  };
}

function findOverridingObservation(
  inputCell: MetricCell,
  outputCell: MetricCell,
) {
  const candidates = [
    ...(inputCell.isOverridden
      ? [
          inputCell.observations.find((obs) => obs.isUserOverride) ??
            inputCell.observations[0],
        ]
      : []),
    ...(outputCell.isOverridden
      ? [
          outputCell.observations.find((obs) => obs.isUserOverride) ??
            outputCell.observations[0],
        ]
      : []),
  ].filter((obs) => obs !== undefined);

  if (candidates.length === 0) {
    return undefined;
  }
  candidates.sort((a, b) =>
    (b.evaluatedAt ?? "").localeCompare(a.evaluatedAt ?? ""),
  );
  return candidates[0];
}

/**
 * Derive a 3:1 blended price cell (`0.75 * input + 0.25 * output`) when both
 * input and output prices exist and `blended_price_per_1m` has not been directly overridden.
 */
export function deriveBlendedPriceCell(
  inputCell: MetricCell | undefined,
  outputCell: MetricCell | undefined,
  existingBlended?: MetricCell,
): MetricCell | undefined {
  if (existingBlended?.isOverridden) {
    return cloneCell(existingBlended);
  }
  if (
    inputCell?.value === null ||
    inputCell?.value === undefined ||
    !Number.isFinite(inputCell.value) ||
    outputCell?.value === null ||
    outputCell?.value === undefined ||
    !Number.isFinite(outputCell.value)
  ) {
    return existingBlended ? cloneCell(existingBlended) : undefined;
  }

  const blendedValue = roundUsd(
    0.75 * inputCell.value + 0.25 * outputCell.value,
  );
  const minInput = inputCell.priceRange?.min ?? inputCell.value;
  const maxInput = inputCell.priceRange?.max ?? inputCell.value;
  const minOutput = outputCell.priceRange?.min ?? outputCell.value;
  const maxOutput = outputCell.priceRange?.max ?? outputCell.value;
  const minBlended = roundUsd(0.75 * minInput + 0.25 * minOutput);
  const maxBlended = roundUsd(0.75 * maxInput + 0.25 * maxOutput);

  const isInherited = inputCell.isInherited || outputCell.isInherited;
  const hasOverriddenComponent = Boolean(
    inputCell.isOverridden || outputCell.isOverridden,
  );
  const overrideObs = hasOverriddenComponent
    ? findOverridingObservation(inputCell, outputCell)
    : undefined;
  const primaryObs =
    overrideObs ?? inputCell.observations[0] ?? outputCell.observations[0];

  const shouldRecomputeObservations =
    !existingBlended ||
    existingBlended.observations.length === 0 ||
    existingBlended.value !== blendedValue ||
    hasOverriddenComponent ||
    existingBlended.isInherited !== isInherited;

  let observations: MetricCell["observations"];
  if (!shouldRecomputeObservations && existingBlended) {
    observations = existingBlended.observations.map((obs) => ({ ...obs }));
  } else if (primaryObs || hasOverriddenComponent) {
    const evaluatedAt = overrideObs?.evaluatedAt ?? primaryObs?.evaluatedAt;
    const sourceUrl = hasOverriddenComponent
      ? undefined
      : primaryObs?.sourceUrl;
    observations = [
      {
        source: overrideObs?.source ?? primaryObs?.source ?? "user_custom",
        rawValue: blendedValue,
        unit: "usd_per_1m" as const,
        ...(evaluatedAt !== undefined ? { evaluatedAt } : {}),
        ...(sourceUrl !== undefined ? { sourceUrl } : {}),
        isUserOverride: hasOverriddenComponent,
        note: isInherited
          ? "Derived 75% input / 25% output · inherited from family"
          : "Derived 75% input / 25% output",
      },
    ];
  } else {
    observations = [];
  }

  return {
    value: blendedValue,
    normalized: null,
    isInherited,
    isOverridden: false,
    ...(minBlended < maxBlended
      ? { priceRange: { min: minBlended, max: maxBlended } }
      : {}),
    observations,
  };
}

/**
 * Scale all metric cells across the full catalog onto `0..100`, deriving
 * `blended_price_per_1m` consistently when both input and output prices exist.
 *
 * - Bounded metrics (`scaleMax !== null`, including all `%` benchmarks) map
 *   directly to their true `0..100` scale.
 * - Unbounded metrics (`scaleMax === null`) use catalog-wide min-max scaling,
 *   inverting `higherIsBetter: false` metrics and returning `100` when `min === max`.
 */
export function normalizeCatalogMetrics(
  models: CanonicalModel[],
  metrics: MetricDefinition[],
): CanonicalModel[] {
  const clonedModels: CanonicalModel[] = models.map((model) => {
    const clonedMetrics: Record<string, MetricCell> = {};
    for (const [key, cell] of Object.entries(model.metrics)) {
      clonedMetrics[key] = {
        ...cloneCell(cell),
        normalized: null,
      };
    }

    const blended = deriveBlendedPriceCell(
      clonedMetrics.input_price_per_1m,
      clonedMetrics.output_price_per_1m,
      clonedMetrics.blended_price_per_1m,
    );
    if (blended) {
      clonedMetrics.blended_price_per_1m = blended;
    }

    return {
      ...model,
      ...(model.modalities ? { modalities: [...model.modalities] } : {}),
      metrics: clonedMetrics,
    };
  });

  const metricMap = new Map<string, MetricDefinition>(
    metrics.map((metric) => [metric.key, metric]),
  );
  if (
    !metricMap.has("blended_price_per_1m") &&
    clonedModels.some((model) => model.metrics.blended_price_per_1m !== undefined)
  ) {
    metricMap.set("blended_price_per_1m", METRIC_REGISTRY.blended_price_per_1m);
  }

  for (const metric of metricMap.values()) {
    const effectiveScaleMax =
      metric.scaleMax !== null && metric.scaleMax > 0
        ? metric.scaleMax
        : metric.unit === "%"
          ? 100
          : null;

    if (effectiveScaleMax !== null) {
      for (const model of clonedModels) {
        const cell = model.metrics[metric.key];
        if (!cell || cell.value === null || !Number.isFinite(cell.value)) {
          continue;
        }
        const rawPct = (cell.value / effectiveScaleMax) * 100;
        cell.normalized = roundNormalized(
          metric.higherIsBetter ? rawPct : 100 - rawPct,
        );
      }
      continue;
    }

    let min = Infinity;
    let max = -Infinity;
    for (const model of clonedModels) {
      const cell = model.metrics[metric.key];
      if (!cell || cell.value === null || !Number.isFinite(cell.value)) {
        continue;
      }
      if (cell.value < min) min = cell.value;
      if (cell.value > max) max = cell.value;
    }

    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      continue;
    }

    const span = max - min;
    for (const model of clonedModels) {
      const cell = model.metrics[metric.key];
      if (!cell || cell.value === null || !Number.isFinite(cell.value)) {
        continue;
      }
      if (span === 0) {
        cell.normalized = 100;
      } else {
        const ratio = metric.higherIsBetter
          ? (cell.value - min) / span
          : (max - cell.value) / span;
        cell.normalized = roundNormalized(ratio * 100);
      }
    }
  }

  return clonedModels;
}

/**
 * Compute per-model capability benchmark coverage across the catalog.
 */
export function computeCatalogCoverage(
  models: CanonicalModel[],
  metrics: MetricDefinition[],
): Map<string, { value: number | null; covered: number; total: number }> {
  return new Map(
    models.map((model) => [
      model.id,
      computeModelAverageNormalized(model, metrics),
    ]),
  );
}
