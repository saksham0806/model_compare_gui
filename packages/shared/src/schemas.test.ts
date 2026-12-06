import { describe, expect, it } from "vitest";
import {
  AppSettingsSchema,
  CanonicalModelSchema,
  CatalogResponseSchema,
  CustomModelSchema,
  MetricCategorySchema,
  MetricDefinitionSchema,
  MetricUnitSchema,
  PinnedHfModelSchema,
  PoolPresetSchema,
  PublicSettingsSchema,
  ScoreOverrideSchema,
  SyncSourceIdSchema,
  SyncSourceStatusSchema,
  UserStateSchema,
} from "./schemas.js";
import { computeModelAverageNormalized } from "./metrics.js";

describe("shared domain schemas", () => {
  it("validates a canonical model with observations and defaults empty user state", () => {
    const model = CanonicalModelSchema.parse({
      id: "anthropic/claude-4-5-sonnet::default",
      familyId: "anthropic/claude-4-5-sonnet",
      name: "Claude 4.5 Sonnet",
      creator: "Anthropic",
      variant: null,
      isOpenWeights: false,
      isCustom: false,
      contextLength: 200000,
      maxOutputTokens: 16384,
      releaseDate: "2025-10-01",
      modalities: ["text", "image"],
      metrics: {
        swe_bench_verified: {
          value: 72.4,
          normalized: 72.4,
          isInherited: false,
          isOverridden: false,
          observations: [
            {
              source: "epoch_ai",
              rawValue: 72.4,
              unit: "%",
              evaluatedAt: "2025-10-02",
              sourceUrl: "https://epoch.ai",
              isUserOverride: false,
            },
          ],
        },
      },
    });
    expect(model.familyId).toBe("anthropic/claude-4-5-sonnet");
    const emptyState = UserStateSchema.parse({});
    expect(emptyState.pools).toEqual([]);
    expect(emptyState.pinnedHfModels).toEqual([]);
    expect(emptyState.customModels).toEqual([]);
    expect(emptyState.scoreOverrides).toEqual([]);
    expect(emptyState.settings.theme).toBe("dark");
    expect(emptyState.settings.defaultShowSparse).toBe(false);
    expect(
      SyncSourceStatusSchema.parse({
        id: "openrouter",
        label: "OpenRouter",
        state: "pending",
        modelCount: 0,
        benchmarkCount: 0,
        attributionUrl: "https://openrouter.ai",
      }).state,
    ).toBe("pending");
  });

  it("averages only available capability benchmarks and reports coverage counts", () => {
    const metrics = [
      {
        key: "swe_bench_verified",
        label: "SWE-bench",
        category: "coding" as const,
        unit: "%" as const,
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "gpqa_diamond",
        label: "GPQA",
        category: "reasoning" as const,
        unit: "%" as const,
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "input_price_per_1m",
        label: "Input $",
        category: "ops" as const,
        unit: "usd_per_1m" as const,
        higherIsBetter: false,
        scaleMax: null,
      },
    ];
    const model = CanonicalModelSchema.parse({
      id: "m1",
      familyId: "m1",
      name: "M1",
      creator: "Acme",
      variant: null,
      isOpenWeights: false,
      isCustom: false,
      metrics: {
        swe_bench_verified: {
          value: 80,
          normalized: 80,
          isInherited: false,
          isOverridden: false,
          observations: [],
        },
        input_price_per_1m: {
          value: 5,
          normalized: 90,
          isInherited: false,
          isOverridden: false,
          observations: [],
        },
      },
    });
    expect(computeModelAverageNormalized(model, metrics)).toEqual({
      value: 80,
      covered: 1,
      total: 2,
    });
  });

  it("returns null average when no capability benchmarks are covered", () => {
    const metrics = [
      MetricDefinitionSchema.parse({
        key: "gpqa_diamond",
        label: "GPQA",
        category: "reasoning",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      }),
    ];
    const model = CanonicalModelSchema.parse({
      id: "m2",
      familyId: "m2",
      name: "M2",
      creator: "Acme",
      variant: "high",
      isOpenWeights: true,
      isCustom: false,
      metrics: {
        gpqa_diamond: {
          value: null,
          normalized: null,
          isInherited: false,
          isOverridden: false,
          observations: [],
        },
      },
    });
    expect(computeModelAverageNormalized(model, metrics)).toEqual({
      value: null,
      covered: 0,
      total: 1,
    });
  });

  it("validates settings, pool presets, custom models, overrides, pinned HF, and catalog responses", () => {
    expect(MetricCategorySchema.options).toEqual([
      "coding",
      "reasoning",
      "math",
      "general",
      "ops",
    ]);
    expect(MetricUnitSchema.options).toEqual([
      "%",
      "index",
      "elo",
      "usd_per_1m",
      "tokens",
      "tok_per_s",
      "seconds",
    ]);
    expect(SyncSourceIdSchema.options).toContain("artificial_analysis");
    expect(SyncSourceIdSchema.options).toContain("user_custom");

    const appSettings = AppSettingsSchema.parse({ aaApiKey: "secret-123" });
    expect(appSettings.theme).toBe("dark");
    expect(appSettings.aaApiKey).toBe("secret-123");

    const pubSettings = PublicSettingsSchema.parse({
      hasAaApiKey: true,
      aaApiKeyMasked: "secr...-123",
    });
    expect(pubSettings.theme).toBe("dark");
    expect(pubSettings.defaultShowSparse).toBe(false);

    const pool = PoolPresetSchema.parse({
      id: "p1",
      name: "Frontier",
      modelIds: ["m1"],
      baselineModelId: null,
      isActive: true,
      createdAt: "2026-12-06T00:00:00Z",
      updatedAt: "2026-12-06T00:00:00Z",
    });
    expect(pool.name).toBe("Frontier");

    const pinned = PinnedHfModelSchema.parse({
      modelId: "hf/qwen-3",
      hfRepoId: "Qwen/Qwen3",
      lastReferencedAt: "2026-12-06T00:00:00Z",
    });
    expect(pinned.hfRepoId).toBe("Qwen/Qwen3");

    const custom = CustomModelSchema.parse({
      id: "custom/my-model",
      name: "My Model",
      creator: "Local",
      createdAt: "2026-12-06T00:00:00Z",
    });
    expect(custom.variant).toBeNull();
    expect(custom.isOpenWeights).toBe(false);

    const override = ScoreOverrideSchema.parse({
      modelId: "m1",
      metricKey: "swe_bench_verified",
      value: 75.5,
      updatedAt: "2026-12-06T00:00:00Z",
    });
    expect(override.value).toBe(75.5);

    const catalog = CatalogResponseSchema.parse({
      models: [],
      metrics: [],
      syncSources: [],
    });
    expect(catalog.models).toEqual([]);
  });
});
