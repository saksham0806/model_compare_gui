import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CanonicalModelSchema,
  MetricDefinitionSchema,
} from "@model-compare/shared";
import { parseEpochAiZipOrCsv } from "../connectors/epochAi.js";
import { parseHuggingFaceRows } from "../connectors/huggingFace.js";
import { parseLiveBenchPayload } from "../connectors/liveBench.js";
import { resolveCatalog } from "./entityResolver.js";
import { METRIC_REGISTRY } from "./metricRegistry.js";
import { normalizeCatalogMetrics } from "./normalization.js";

const FIXTURES_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "../connectors/fixtures",
);

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES_DIR, name), "utf8");
}

describe("resolveCatalog", () => {
  it("merges matching models across OpenRouter, LiveBench, and Epoch AI", () => {
    const { models } = resolveCatalog(
      [
        {
          source: "openrouter",
          sourceModelId: "anthropic/claude-sonnet-4-5",
          rawName: "Claude 4.5 Sonnet",
          creator: "Anthropic",
          contextLength: 200000,
          pricing: { inputPer1M: 3, outputPer1M: 15 },
          scores: [],
        },
        {
          source: "epoch_ai",
          sourceModelId: "claude-sonnet-4-5",
          rawName: "Claude 4.5 Sonnet",
          creator: "Anthropic",
          scores: [
            {
              metricKey: "swe_bench_verified",
              value: 72.4,
              unit: "%",
              sourceUrl: "https://epoch.ai",
            },
          ],
        },
        {
          source: "livebench",
          sourceModelId: "claude-4.5-sonnet",
          rawName: "Claude 4.5 Sonnet",
          creator: "Anthropic",
          scores: [
            {
              metricKey: "livebench_coding",
              value: 68.1,
              unit: "%",
              sourceUrl: "https://livebench.ai",
            },
          ],
        },
      ],
      [],
      [],
    );
    expect(models).toHaveLength(1);
    expect(models[0].metrics.swe_bench_verified.value).toBe(72.4);
    expect(models[0].metrics.livebench_coding.value).toBe(68.1);
    expect(models[0].metrics.swe_bench_verified.normalized).toBeNull();
    expect(models[0].metrics.blended_price_per_1m.value).toBeCloseTo(6, 6);
    expect(models[0].metrics.blended_price_per_1m.normalized).toBeNull();
  });

  it("inherits family specs to scored effort variants and hides score-less base models", () => {
    const { models } = resolveCatalog(
      [
        {
          source: "openrouter",
          sourceModelId: "openai/o3",
          rawName: "o3",
          creator: "OpenAI",
          contextLength: 200000,
          pricing: { inputPer1M: 10, outputPer1M: 40 },
          scores: [],
        },
        {
          source: "epoch_ai",
          sourceModelId: "o3-high",
          rawName: "o3 (high)",
          creator: "OpenAI",
          scores: [
            {
              metricKey: "gpqa_diamond",
              value: 87.7,
              unit: "%",
              sourceUrl: "https://epoch.ai",
            },
          ],
        },
        {
          source: "epoch_ai",
          sourceModelId: "o3-low",
          rawName: "o3 (low)",
          creator: "OpenAI",
          scores: [
            {
              metricKey: "gpqa_diamond",
              value: 78.2,
              unit: "%",
              sourceUrl: "https://epoch.ai",
            },
          ],
        },
      ],
      [],
      [],
    );
    expect(models.map((m) => m.variant).sort()).toEqual(["high", "low"]);
    expect(models[0].contextLength).toBe(200000);
    expect(models[0].metrics.input_price_per_1m.isInherited).toBe(true);
    expect(models[0].metrics.output_price_per_1m.isInherited).toBe(true);
    expect(models[0].metrics.blended_price_per_1m.isInherited).toBe(true);
    expect(models[0].metrics.input_price_per_1m.observations[0]?.note).toContain(
      "inherited from family",
    );
  });

  it("keeps un-varied base model visible if it has standalone benchmark scores and applies pricing/override precedence", () => {
    const { models } = resolveCatalog(
      [
        {
          source: "models_dev",
          sourceModelId: "llama-4",
          rawName: "Llama 4",
          creator: "Meta",
          pricing: { inputPer1M: 0.4, outputPer1M: 1.2, isFirstParty: false },
          scores: [],
        },
        {
          source: "models_dev",
          sourceModelId: "llama-4-fast",
          rawName: "Llama 4",
          creator: "Meta",
          pricing: { inputPer1M: 0.8, outputPer1M: 2.0, isFirstParty: false },
          scores: [],
        },
        {
          source: "openrouter",
          sourceModelId: "meta-llama/llama-4",
          rawName: "Llama 4",
          creator: "Meta",
          pricing: { inputPer1M: 0.5, outputPer1M: 1.5 },
          scores: [],
        },
        {
          source: "artificial_analysis",
          sourceModelId: "llama-4",
          rawName: "Llama 4",
          creator: "Meta",
          pricing: { inputPer1M: 0.9, outputPer1M: 2.5 },
          scores: [
            {
              metricKey: "gpqa_diamond",
              value: 65,
              unit: "%",
              sourceUrl: "https://artificialanalysis.ai",
            },
          ],
        },
      ],
      [],
      [
        {
          modelId: "meta-llama/llama-4::default",
          metricKey: "gpqa_diamond",
          value: 70,
          updatedAt: "2026-12-06T00:00:00Z",
        },
      ],
    );
    expect(models).toHaveLength(1);
    expect(models[0].metrics.input_price_per_1m.value).toBe(0.5);
    expect(models[0].metrics.input_price_per_1m.priceRange).toEqual({
      min: 0.4,
      max: 0.8,
    });
    expect(models[0].metrics.gpqa_diamond.value).toBe(70);
    expect(models[0].metrics.gpqa_diamond.isOverridden).toBe(true);
    expect(
      models[0].metrics.gpqa_diamond.observations.some(
        (o) => o.source === "artificial_analysis",
      ),
    ).toBe(true);
  });

  it("keeps score-less base visible when no scored variants exist and keeps scored base alongside scored variants", () => {
    const noVariantCatalog = resolveCatalog(
      [
        {
          source: "openrouter",
          sourceModelId: "openai/gpt-5",
          rawName: "GPT-5",
          creator: "OpenAI",
          scores: [],
        },
      ],
      [],
      [],
    );
    expect(noVariantCatalog.models).toHaveLength(1);
    expect(noVariantCatalog.models[0].variant).toBeNull();

    const bothScoredCatalog = resolveCatalog(
      [
        {
          source: "openrouter",
          sourceModelId: "anthropic/claude-sonnet-4-5",
          rawName: "Claude 4.5 Sonnet",
          creator: "Anthropic",
          contextLength: 200000,
          pricing: { inputPer1M: 3, outputPer1M: 15 },
          scores: [],
        },
        {
          source: "epoch_ai",
          sourceModelId: "claude-sonnet-4-5",
          rawName: "Claude 4.5 Sonnet",
          creator: "Anthropic",
          scores: [
            {
              metricKey: "swe_bench_verified",
              value: 72.4,
              unit: "%",
              sourceUrl: "https://epoch.ai",
            },
          ],
        },
        {
          source: "livebench",
          sourceModelId: "claude-sonnet-4-5-thinking",
          rawName: "Claude 4.5 Sonnet (Thinking)",
          creator: "Anthropic",
          scores: [
            {
              metricKey: "livebench_reasoning",
              value: 81.2,
              unit: "%",
              sourceUrl: "https://livebench.ai",
            },
          ],
        },
      ],
      [],
      [],
    );
    expect(bothScoredCatalog.models.map((m) => m.variant)).toEqual(
      expect.arrayContaining([null, "thinking"]),
    );
    expect(bothScoredCatalog.models).toHaveLength(2);
  });

  it("excludes OpenRouter :batch routes, collapses :free routes without polluting pricing, and unifies Alibaba/Qwen aliases", () => {
    const { models } = resolveCatalog(
      [
        {
          source: "openrouter",
          sourceModelId: "qwen/qwen3.8-max",
          rawName: "Qwen 3.8 Max",
          creator: "Qwen",
          contextLength: 131072,
          pricing: { inputPer1M: 1.2, outputPer1M: 6.0 },
          scores: [],
        },
        {
          source: "openrouter",
          sourceModelId: "qwen/qwen3.8-max:batch",
          rawName: "Qwen 3.8 Max (batch)",
          creator: "Qwen",
          contextLength: 131072,
          pricing: { inputPer1M: 0.6, outputPer1M: 3.0 },
          scores: [],
        },
        {
          source: "openrouter",
          sourceModelId: "qwen/qwen3.8-max:free",
          rawName: "Qwen 3.8 Max (free)",
          creator: "Qwen",
          contextLength: 131072,
          pricing: { inputPer1M: 0, outputPer1M: 0 },
          scores: [],
        },
        {
          source: "models_dev",
          sourceModelId: "freehost/qwen3.8-max",
          rawName: "Qwen3.8-Max",
          creator: "Alibaba",
          pricing: {
            inputPer1M: 0,
            outputPer1M: 0,
            hostId: "freehost",
            isFirstParty: false,
          },
          scores: [],
        },
        {
          source: "models_dev",
          sourceModelId: "alibaba/qwen3.8-max",
          rawName: "Qwen3.8-Max",
          creator: "Alibaba",
          pricing: {
            inputPer1M: 1.0,
            outputPer1M: 5.0,
            hostId: "alibaba",
            isFirstParty: true,
          },
          scores: [],
        },
        {
          source: "livebench",
          sourceModelId: "qwen3.8-max",
          rawName: "qwen3.8-max",
          creator: "Qwen",
          scores: [
            {
              metricKey: "livebench_long_agentic",
              value: 26.6,
              unit: "%",
              sourceUrl: "https://livebench.ai",
            },
          ],
        },
      ],
      [],
      [],
    );

    expect(models).toHaveLength(1);
    expect(models[0].variant).toBeNull();
    // First-party Models.dev pricing (1.0) takes precedence over OpenRouter (1.2); :batch (0.6) excluded
    expect(models[0].metrics.input_price_per_1m.value).toBe(1.0);
    expect(models[0].metrics.input_price_per_1m.priceRange).toEqual({
      min: 1.0,
      max: 1.2,
    });
    expect(models[0].metrics.livebench_long_agentic.value).toBe(26.6);
  });

  it("distinguishes Qwen*-Max product names from effort variants and keeps LiveBench max vs xhigh separate", () => {
    const { models } = resolveCatalog(
      [
        {
          source: "epoch_ai",
          sourceModelId: "qwen4-max_xhigh",
          rawName: "Qwen4-Max (xhigh)",
          creator: "Alibaba",
          scores: [
            {
              metricKey: "gpqa_diamond",
              value: 94.0,
              unit: "%",
              sourceUrl: "https://epoch.ai",
            },
          ],
        },
        {
          source: "livebench",
          sourceModelId: "qwen4-max",
          rawName: "qwen4-max",
          creator: "Qwen",
          scores: [
            {
              metricKey: "livebench_coding",
              value: 69.8,
              unit: "%",
              sourceUrl: "https://livebench.ai",
            },
          ],
        },
        {
          source: "livebench",
          sourceModelId: "claude-opus-5-5-max-effort",
          rawName: "claude-opus-5-5-max-effort",
          creator: "Anthropic",
          scores: [
            {
              metricKey: "livebench_coding",
              value: 89.2,
              unit: "%",
              sourceUrl: "https://livebench.ai",
            },
          ],
        },
        {
          source: "livebench",
          sourceModelId: "claude-opus-5-5-xhigh-effort",
          rawName: "claude-opus-5-5-xhigh-effort",
          creator: "Anthropic",
          scores: [
            {
              metricKey: "livebench_coding",
              value: 89.2,
              unit: "%",
              sourceUrl: "https://livebench.ai",
            },
          ],
        },
      ],
      [],
      [],
    );

    const qwenModels = models.filter((m) => m.name.toLowerCase().includes("qwen4"));
    expect(qwenModels).toHaveLength(2);
    expect(
      qwenModels
        .map((m) => m.variant)
        .sort((a, b) => (a ?? "").localeCompare(b ?? "")),
    ).toEqual([null, "xhigh"]);
    expect(new Set(qwenModels.map((m) => m.familyId)).size).toBe(1);

    const claudeModels = models.filter((m) => m.creator === "Anthropic");
    expect(claudeModels).toHaveLength(2);
    expect(claudeModels.map((m) => m.variant).sort()).toEqual(["max", "xhigh"]);
    expect(new Set(claudeModels.map((m) => m.familyId)).size).toBe(1);
  });

  it("applies Models.dev median pricing, keeps gpqa distinct from gpqa_diamond, and applies benchmark source precedence", () => {
    const { models, metrics } = resolveCatalog(
      [
        {
          source: "models_dev",
          sourceModelId: "groq/qwen-2.5-72b",
          rawName: "Qwen2.5-72B-Instruct",
          creator: "Qwen",
          pricing: {
            inputPer1M: 0.2,
            outputPer1M: 0.4,
            hostId: "groq",
            isFirstParty: false,
          },
          scores: [],
        },
        {
          source: "models_dev",
          sourceModelId: "together/qwen-2.5-72b",
          rawName: "Qwen2.5-72B-Instruct",
          creator: "Qwen",
          pricing: {
            inputPer1M: 0.6,
            outputPer1M: 1.2,
            hostId: "together",
            isFirstParty: false,
          },
          scores: [],
        },
        {
          source: "models_dev",
          sourceModelId: "deepinfra/qwen-2.5-72b",
          rawName: "Qwen2.5-72B-Instruct",
          creator: "Qwen",
          pricing: {
            inputPer1M: 1.2,
            outputPer1M: 2.4,
            hostId: "deepinfra",
            isFirstParty: false,
          },
          scores: [],
        },
        {
          source: "huggingface",
          sourceModelId: "Qwen/Qwen2.5-72B-Instruct",
          rawName: "Qwen2.5-72B-Instruct",
          creator: "Qwen",
          isOpenWeights: true,
          hfRepoId: "Qwen/Qwen2.5-72B-Instruct",
          parameterCount: 72.7,
          license: "other",
          scores: [
            {
              metricKey: "gpqa",
              value: 16.7,
              unit: "%",
              sourceUrl: "https://huggingface.co/Qwen/Qwen2.5-72B-Instruct",
            },
            {
              metricKey: "math_lvl_5",
              value: 59.8,
              unit: "%",
              sourceUrl: "https://huggingface.co/Qwen/Qwen2.5-72B-Instruct",
            },
          ],
        },
        {
          source: "epoch_ai",
          sourceModelId: "qwen2.5-72b-instruct",
          rawName: "Qwen2.5-72B-Instruct",
          creator: "Alibaba",
          scores: [
            {
              metricKey: "math_lvl_5",
              value: 62.5,
              unit: "%",
              sourceUrl: "https://epoch.ai/benchmarks",
            },
            {
              metricKey: "gpqa_diamond",
              value: 49.0,
              unit: "%",
              sourceUrl: "https://epoch.ai/benchmarks",
            },
            {
              metricKey: "new_custom_coding_eval",
              value: 55.5,
              unit: "%",
              sourceUrl: "https://epoch.ai/benchmarks",
            },
          ],
        },
        {
          source: "artificial_analysis",
          sourceModelId: "aa-qwen",
          rawName: "Qwen2.5-72B-Instruct",
          creator: "Alibaba",
          pricing: { inputPer1M: 2.0, outputPer1M: 4.0 },
          scores: [
            {
              metricKey: "gpqa_diamond",
              value: 44.0,
              unit: "%",
              sourceUrl: "https://artificialanalysis.ai",
            },
          ],
        },
      ],
      [],
      [],
    );

    expect(models).toHaveLength(1);
    const model = models[0];
    expect(model.metrics.input_price_per_1m.value).toBe(0.6); // median of 0.2, 0.6, 1.2
    expect(model.metrics.input_price_per_1m.priceRange).toEqual({
      min: 0.2,
      max: 1.2,
    });
    // Epoch AI > HF for math_lvl_5, Epoch AI > AA for gpqa_diamond, gpqa stays separate
    expect(model.metrics.math_lvl_5.value).toBe(62.5);
    expect(model.metrics.math_lvl_5.observations).toHaveLength(2);
    expect(model.metrics.gpqa_diamond.value).toBe(49.0);
    expect(model.metrics.gpqa.value).toBe(16.7);
    expect(model.hfRepoId).toBe("Qwen/Qwen2.5-72B-Instruct");
    expect(model.parameterCount).toBe(72.7);
    expect(model.isOpenWeights).toBe(true);

    // Dynamic metric registration
    const dynamicDef = metrics.find((m) => m.key === "new_custom_coding_eval");
    expect(dynamicDef).toMatchObject({
      key: "new_custom_coding_eval",
      category: "coding",
      unit: "%",
      higherIsBetter: true,
      scaleMax: 100,
    });
  });

  it("overlays customModels and applies scoreOverrides on custom models and price cells", () => {
    const { models } = resolveCatalog(
      [],
      [
        {
          id: "custom/local-model",
          name: "My Local 70B",
          creator: "Internal",
          variant: null,
          isOpenWeights: true,
          specs: {
            contextLength: 65536,
            maxOutputTokens: 8192,
            inputPricePer1M: 0.5,
            outputPricePer1M: 1.5,
          },
          createdAt: "2026-12-06T00:00:00Z",
        },
      ],
      [
        {
          modelId: "custom/local-model",
          metricKey: "swe_bench_verified",
          value: 61.5,
          note: "internal run",
          updatedAt: "2026-12-06T01:00:00Z",
        },
        {
          modelId: "custom/local-model",
          metricKey: "input_price_per_1m",
          value: 2.0,
          updatedAt: "2026-12-06T01:05:00Z",
        },
      ],
    );

    expect(models).toHaveLength(1);
    const custom = models[0];
    expect(custom.isCustom).toBe(true);
    expect(custom.contextLength).toBe(65536);
    expect(custom.metrics.swe_bench_verified.value).toBe(61.5);
    expect(custom.metrics.swe_bench_verified.isOverridden).toBe(true);
    expect(custom.metrics.swe_bench_verified.normalized).toBeNull();
    expect(custom.metrics.input_price_per_1m.value).toBe(2.0);
    expect(custom.metrics.input_price_per_1m.isOverridden).toBe(true);
    // 0.75 * 2.0 + 0.25 * 1.5 = 1.875
    expect(custom.metrics.blended_price_per_1m.value).toBeCloseTo(1.875, 6);
    expect(custom.metrics.blended_price_per_1m.observations[0]?.rawValue).toBeCloseTo(
      1.875,
      6,
    );
    expect(custom.metrics.blended_price_per_1m.observations[0]?.isUserOverride).toBe(
      true,
    );
    expect(custom.metrics.blended_price_per_1m.observations[0]?.evaluatedAt).toBe(
      "2026-12-06T01:05:00Z",
    );
  });

  it("recomputes blended_price_per_1m observations when one inherited price metric is overridden on a variant and drops $0/:free-only pricing", () => {
    const { models } = resolveCatalog(
      [
        {
          source: "openrouter",
          sourceModelId: "openai/o3",
          rawName: "o3",
          creator: "OpenAI",
          pricing: { inputPer1M: 10, outputPer1M: 40 },
          scores: [],
        },
        {
          source: "epoch_ai",
          sourceModelId: "o3-high",
          rawName: "o3 (high)",
          creator: "OpenAI",
          scores: [
            {
              metricKey: "gpqa_diamond",
              value: 87.7,
              unit: "%",
              sourceUrl: "https://epoch.ai",
            },
          ],
        },
        {
          source: "openrouter",
          sourceModelId: "acme/free-only:free",
          rawName: "Free Only (free)",
          creator: "Acme",
          pricing: { inputPer1M: 0, outputPer1M: 0 },
          scores: [],
        },
      ],
      [],
      [
        {
          modelId: "openai/o3::high",
          metricKey: "output_price_per_1m",
          value: 80,
          updatedAt: "2026-12-06T03:00:00Z",
        },
      ],
    );

    const o3High = models.find((m) => m.id === "openai/o3::high");
    expect(o3High).toBeDefined();
    // 0.75 * 10 (inherited) + 0.25 * 80 (overridden) = 27.5
    expect(o3High?.metrics.blended_price_per_1m.value).toBeCloseTo(27.5, 6);
    expect(
      o3High?.metrics.blended_price_per_1m.observations[0]?.rawValue,
    ).toBeCloseTo(27.5, 6);
    expect(
      o3High?.metrics.blended_price_per_1m.observations[0]?.isUserOverride,
    ).toBe(true);
    expect(
      o3High?.metrics.blended_price_per_1m.observations[0]?.evaluatedAt,
    ).toBe("2026-12-06T03:00:00Z");

    const freeOnly = models.find((m) => m.id === "acme/free-only::default");
    expect(freeOnly).toBeDefined();
    expect(freeOnly?.metrics.input_price_per_1m).toBeUndefined();
    expect(freeOnly?.metrics.output_price_per_1m).toBeUndefined();
    expect(freeOnly?.metrics.blended_price_per_1m).toBeUndefined();
  });

  it("merges unknown-creator records without duplicating known records and resolves real upstream fixtures into valid shared schemas", () => {
    const epochRecords = parseEpochAiZipOrCsv({
      "gpqa_diamond.csv": readFixture("epochAi-gpqa-diamond.csv"),
      "swe_bench_verified.csv": readFixture("epochAi-swe-bench-verified.csv"),
      "frontiermath.csv": readFixture("epochAi-frontiermath.csv"),
      "model_metadata.csv": readFixture("epochAi-model-metadata.csv"),
    });
    const liveBenchV1 = parseLiveBenchPayload({
      csvText: readFixture("livebench-v1-table.csv"),
      categories: JSON.parse(readFixture("livebench-v1-categories.json")),
      evaluatedAt: "2026-06-25",
    });
    const liveBenchV2 = parseLiveBenchPayload({
      csvText: readFixture("livebench-v2-table.csv"),
      categories: JSON.parse(readFixture("livebench-v2-categories.json")),
      evaluatedAt: "2026-11-06",
    });
    const hfRecords = parseHuggingFaceRows(
      JSON.parse(readFixture("huggingface-rows.json")),
    );

    // Also include an unknown-creator record matching a known-creator model (tests deduplication order)
    const unknownCreatorRecord = {
      source: "livebench" as const,
      sourceModelId: "qwen3.8-max",
      rawName: "qwen3.8-max",
      creator: "Unknown",
      scores: [
        {
          metricKey: "livebench_custom_probe",
          value: 75.5,
          unit: "%" as const,
          sourceUrl: "https://livebench.ai",
        },
      ],
    };

    const { models, metrics } = resolveCatalog(
      [unknownCreatorRecord, ...epochRecords, ...liveBenchV1, ...liveBenchV2, ...hfRecords],
      [],
      [],
    );
    const normalized = normalizeCatalogMetrics(models, metrics);

    expect(normalized.length).toBeGreaterThan(15);
    expect(Object.keys(METRIC_REGISTRY).length).toBeGreaterThan(25);
    for (const metric of metrics) {
      expect(() => MetricDefinitionSchema.parse(metric)).not.toThrow();
    }
    for (const model of normalized) {
      expect(() => CanonicalModelSchema.parse(model)).not.toThrow();
    }

    // Qwen 3.8 Max appeared in LiveBench v1, v2, and our unknown-creator record — should merge into 1 entry
    const qwen38Max = normalized.filter(
      (m) =>
        m.creator === "Qwen" &&
        m.name.toLowerCase().includes("3.8") &&
        m.name.toLowerCase().includes("max"),
    );
    expect(qwen38Max).toHaveLength(1);
    expect(qwen38Max[0].metrics.livebench_custom_probe.value).toBe(75.5);
    expect(qwen38Max[0].metrics.livebench_custom_probe.observations).toHaveLength(1);
    expect(qwen38Max[0].metrics.livebench_long_agentic.value).toBe(26.6);
    expect(qwen38Max[0].metrics.livebench_coding.normalized).toBeCloseTo(60.9, 1);

    // Claude Opus 5.5 max-effort vs xhigh-effort remain separate variants in the same family
    const opus55 = normalized.filter((m) =>
      m.name.toLowerCase().includes("claude-opus-5-5"),
    );
    expect(opus55).toHaveLength(2);
    expect(opus55.map((m) => m.variant).sort()).toEqual(["max", "xhigh"]);
  });

  it("infers DeepSeek rather than Meta for unknown-creator deepseek-r1-distill-llama models", () => {
    const { models } = resolveCatalog(
      [
        {
          source: "livebench",
          sourceModelId: "deepseek-r1-distill-llama-70b",
          rawName: "DeepSeek-R1-Distill-Llama-70B",
          creator: "Unknown",
          scores: [
            {
              metricKey: "livebench_math",
              value: 74.2,
              unit: "%",
              sourceUrl: "https://livebench.ai",
            },
          ],
        },
        {
          source: "livebench",
          sourceModelId: "llama-3.3-70b-instruct",
          rawName: "Llama-3.3-70B-Instruct",
          creator: "Unknown",
          scores: [
            {
              metricKey: "livebench_math",
              value: 60.1,
              unit: "%",
              sourceUrl: "https://livebench.ai",
            },
          ],
        },
      ],
      [],
      [],
    );

    const distill = models.find((m) =>
      m.name.toLowerCase().includes("distill-llama"),
    );
    const llama = models.find((m) =>
      m.name.toLowerCase().includes("llama-3.3"),
    );
    expect(distill?.creator).toBe("DeepSeek");
    expect(llama?.creator).toBe("Meta");
  });
});
