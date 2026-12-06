import { describe, expect, it } from "vitest";
import type { CanonicalModel, MetricDefinition } from "@model-compare/shared";
import {
  computeCatalogCoverage,
  deriveBlendedPriceCell,
  normalizeCatalogMetrics,
} from "./normalization.js";

describe("normalizeCatalogMetrics", () => {
  it("scales bounded % directly, inverts lowerIsBetter, and avoids NaN when min === max", () => {
    const metrics = [
      {
        key: "gpqa_diamond",
        label: "GPQA",
        category: "reasoning",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "input_price_per_1m",
        label: "Input $",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
      {
        key: "output_speed_tps",
        label: "Speed",
        category: "ops",
        unit: "tok_per_s",
        higherIsBetter: true,
        scaleMax: null,
      },
    ] as const;

    const normalized = normalizeCatalogMetrics(
      [
        {
          id: "cheap",
          familyId: "cheap",
          name: "Cheap",
          creator: "A",
          variant: null,
          isOpenWeights: true,
          isCustom: false,
          metrics: {
            gpqa_diamond: {
              value: 60,
              normalized: null,
              isInherited: false,
              isOverridden: false,
              observations: [],
            },
            input_price_per_1m: {
              value: 1,
              normalized: null,
              isInherited: false,
              isOverridden: false,
              observations: [],
            },
            output_speed_tps: {
              value: 120,
              normalized: null,
              isInherited: false,
              isOverridden: false,
              observations: [],
            },
          },
        },
        {
          id: "pricey",
          familyId: "pricey",
          name: "Pricey",
          creator: "B",
          variant: null,
          isOpenWeights: false,
          isCustom: false,
          metrics: {
            input_price_per_1m: {
              value: 11,
              normalized: null,
              isInherited: false,
              isOverridden: false,
              observations: [],
            },
          },
        },
      ],
      [...metrics],
    );

    expect(normalized[0].metrics.gpqa_diamond.normalized).toBe(60);
    expect(normalized[0].metrics.input_price_per_1m.normalized).toBe(100);
    expect(normalized[1].metrics.input_price_per_1m.normalized).toBe(0);
    expect(normalized[0].metrics.output_speed_tps.normalized).toBe(100);
  });

  it("derives blended_price_per_1m (0.75 * input + 0.25 * output) and normalizes unbounded higherIsBetter metrics", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "input_price_per_1m",
        label: "Input $",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
      {
        key: "output_price_per_1m",
        label: "Output $",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
      {
        key: "blended_price_per_1m",
        label: "Blended $",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
      {
        key: "aa_intelligence_index",
        label: "AA Intelligence",
        category: "general",
        unit: "index",
        higherIsBetter: true,
        scaleMax: null,
      },
    ];

    const inputModels: CanonicalModel[] = [
      {
        id: "m1",
        familyId: "m1",
        name: "M1",
        creator: "A",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        metrics: {
          input_price_per_1m: {
            value: 2,
            normalized: null,
            isInherited: false,
            isOverridden: false,
            priceRange: { min: 1, max: 4 },
            observations: [],
          },
          output_price_per_1m: {
            value: 10,
            normalized: null,
            isInherited: false,
            isOverridden: false,
            priceRange: { min: 8, max: 12 },
            observations: [],
          },
          aa_intelligence_index: {
            value: 40,
            normalized: null,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
      {
        id: "m2",
        familyId: "m2",
        name: "M2",
        creator: "B",
        variant: null,
        isOpenWeights: true,
        isCustom: false,
        metrics: {
          input_price_per_1m: {
            value: 10,
            normalized: null,
            isInherited: true,
            isOverridden: false,
            observations: [],
          },
          output_price_per_1m: {
            value: 30,
            normalized: null,
            isInherited: true,
            isOverridden: false,
            observations: [],
          },
          aa_intelligence_index: {
            value: 80,
            normalized: null,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
      {
        id: "m3",
        familyId: "m3",
        name: "M3",
        creator: "C",
        variant: null,
        isOpenWeights: true,
        isCustom: false,
        metrics: {
          input_price_per_1m: {
            value: 1,
            normalized: null,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          aa_intelligence_index: {
            value: 60,
            normalized: null,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
    ];

    const normalized = normalizeCatalogMetrics(inputModels, metrics);
    // Input models should not have been mutated
    expect(inputModels[0].metrics.blended_price_per_1m).toBeUndefined();
    expect(inputModels[0].metrics.aa_intelligence_index.normalized).toBeNull();

    // m1 blended = 0.75 * 2 + 0.25 * 10 = 4.0, range = [0.75*1+0.25*8 = 2.75, 0.75*4+0.25*12 = 6.0]
    expect(normalized[0].metrics.blended_price_per_1m.value).toBe(4);
    expect(normalized[0].metrics.blended_price_per_1m.priceRange).toEqual({
      min: 2.75,
      max: 6,
    });
    expect(normalized[0].metrics.blended_price_per_1m.normalized).toBe(100);

    // m2 blended = 0.75 * 10 + 0.25 * 30 = 15.0 (most expensive -> 0)
    expect(normalized[1].metrics.blended_price_per_1m.value).toBe(15);
    expect(normalized[1].metrics.blended_price_per_1m.isInherited).toBe(true);
    expect(normalized[1].metrics.blended_price_per_1m.normalized).toBe(0);

    // m3 lacks output_price_per_1m so blended is not fabricated
    expect(normalized[2].metrics.blended_price_per_1m).toBeUndefined();

    // Unbounded higherIsBetter: 40 -> 0, 60 -> 50, 80 -> 100
    expect(normalized[0].metrics.aa_intelligence_index.normalized).toBe(0);
    expect(normalized[2].metrics.aa_intelligence_index.normalized).toBe(50);
    expect(normalized[1].metrics.aa_intelligence_index.normalized).toBe(100);
  });

  it("handles null cell values and single-value lowerIsBetter metrics without NaN", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "ttft_seconds",
        label: "TTFT",
        category: "ops",
        unit: "seconds",
        higherIsBetter: false,
        scaleMax: null,
      },
      {
        key: "swe_bench_verified",
        label: "SWE-bench",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];

    const normalized = normalizeCatalogMetrics(
      [
        {
          id: "m1",
          familyId: "m1",
          name: "M1",
          creator: "A",
          variant: null,
          isOpenWeights: false,
          isCustom: false,
          metrics: {
            ttft_seconds: {
              value: 1.2,
              normalized: null,
              isInherited: false,
              isOverridden: false,
              observations: [],
            },
            swe_bench_verified: {
              value: null,
              normalized: null,
              isInherited: false,
              isOverridden: false,
              observations: [],
            },
          },
        },
      ],
      metrics,
    );

    expect(normalized[0].metrics.ttft_seconds.normalized).toBe(100);
    expect(normalized[0].metrics.swe_bench_verified.normalized).toBeNull();

    const coverage = computeCatalogCoverage(normalized, metrics);
    expect(coverage.get("m1")).toEqual({ value: null, covered: 0, total: 1 });
  });

  it("recomputes blended_price_per_1m observation when component price changes or is overridden", () => {
    const derived = deriveBlendedPriceCell(
      {
        value: 2,
        normalized: null,
        isInherited: false,
        isOverridden: true,
        observations: [
          {
            source: "user_custom",
            rawValue: 2,
            unit: "usd_per_1m",
            evaluatedAt: "2026-12-06T02:00:00Z",
            isUserOverride: true,
          },
        ],
      },
      {
        value: 10,
        normalized: null,
        isInherited: true,
        isOverridden: false,
        observations: [
          {
            source: "openrouter",
            rawValue: 10,
            unit: "usd_per_1m",
            evaluatedAt: "2026-12-05T00:00:00Z",
            isUserOverride: false,
            note: "inherited from family",
          },
        ],
      },
      {
        value: 17.5,
        normalized: null,
        isInherited: true,
        isOverridden: false,
        observations: [
          {
            source: "openrouter",
            rawValue: 17.5,
            unit: "usd_per_1m",
            isUserOverride: false,
            note: "stale observation",
          },
        ],
      },
    );

    expect(derived?.value).toBe(4);
    expect(derived?.isInherited).toBe(true);
    expect(derived?.observations).toHaveLength(1);
    expect(derived?.observations[0]).toMatchObject({
      source: "user_custom",
      rawValue: 4,
      evaluatedAt: "2026-12-06T02:00:00Z",
      isUserOverride: true,
    });
  });
});
