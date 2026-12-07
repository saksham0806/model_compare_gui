import { describe, expect, it, vi } from "vitest";
import { CatalogResponseSchema, type UserState } from "@model-compare/shared";
import type { RawModelRecord } from "../connectors/types.js";
import { createSyncEngine } from "./syncEngine.js";

function makeState(overrides: Partial<UserState> = {}): UserState {
  return {
    pools: [],
    pinnedHfModels: [],
    customModels: [],
    scoreOverrides: [],
    settings: {
      theme: "dark",
      defaultShowSparse: false,
    },
    ...overrides,
  };
}

function makeConnectors(
  overrides: Partial<{
    openrouter: () => Promise<RawModelRecord[]>;
    models_dev: () => Promise<RawModelRecord[]>;
    epoch_ai: () => Promise<RawModelRecord[]>;
    livebench: () => Promise<RawModelRecord[]>;
    huggingface: () => Promise<RawModelRecord[]>;
    artificial_analysis: (apiKey: string) => Promise<RawModelRecord[]>;
  }> = {},
) {
  return {
    openrouter: vi.fn<() => Promise<RawModelRecord[]>>().mockResolvedValue([]),
    models_dev: vi.fn<() => Promise<RawModelRecord[]>>().mockResolvedValue([]),
    epoch_ai: vi.fn<() => Promise<RawModelRecord[]>>().mockResolvedValue([]),
    livebench: vi.fn<() => Promise<RawModelRecord[]>>().mockResolvedValue([]),
    huggingface: vi.fn<() => Promise<RawModelRecord[]>>().mockResolvedValue([]),
    artificial_analysis: vi
      .fn<(apiKey: string) => Promise<RawModelRecord[]>>()
      .mockResolvedValue([]),
    ...overrides,
  };
}

describe("SyncEngine", () => {
  it("isolates connector failures and preserves healthy sources across single-source retry", async () => {
    const fetchEpochAi = vi
      .fn<() => Promise<RawModelRecord[]>>()
      .mockRejectedValueOnce(new Error("HTTP 500"))
      .mockResolvedValueOnce([
        {
          source: "epoch_ai",
          sourceModelId: "gpt-5",
          rawName: "GPT-5",
          creator: "OpenAI",
          scores: [
            {
              metricKey: "gpqa_diamond",
              value: 84.2,
              unit: "%",
              sourceUrl: "https://epoch.ai/benchmarks",
            },
          ],
        },
      ]);
    const fetchOpenRouter = vi
      .fn<() => Promise<RawModelRecord[]>>()
      .mockResolvedValue([
        {
          source: "openrouter",
          sourceModelId: "openai/gpt-5",
          rawName: "GPT-5",
          creator: "OpenAI",
          contextLength: 400000,
          scores: [],
        },
      ]);

    const engine = createSyncEngine({
      connectors: makeConnectors({
        openrouter: fetchOpenRouter,
        epoch_ai: fetchEpochAi,
      }),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore: {
        read: async () =>
          makeState({
            pinnedHfModels: [
              {
                modelId: "org/deep::default",
                hfRepoId: "org/deep",
                lastReferencedAt: "2026-12-06",
              },
            ],
          }),
      },
    });

    await engine.syncAll();

    const epochError = engine.getStatus().find((s) => s.id === "epoch_ai");
    expect(epochError?.state).toBe("error");
    expect(epochError?.error).toContain("HTTP 500");
    expect(engine.getStatus().find((s) => s.id === "openrouter")?.state).toBe(
      "ready",
    );

    const firstCatalog = await engine.getMergedCatalog();
    expect(firstCatalog.models).toHaveLength(1);
    expect(firstCatalog.models[0].metrics.gpqa_diamond).toBeUndefined();

    await engine.syncSource("epoch_ai");

    const epochReady = engine.getStatus().find((s) => s.id === "epoch_ai");
    expect(epochReady?.state).toBe("ready");
    expect(epochReady?.error).toBeNull();
    expect(epochReady?.modelCount).toBe(1);
    expect(epochReady?.benchmarkCount).toBe(1);
    expect(fetchOpenRouter).toHaveBeenCalledTimes(1);

    const retriedCatalog = await engine.getMergedCatalog();
    expect(retriedCatalog.models).toHaveLength(1);
    expect(retriedCatalog.models[0].metrics.gpqa_diamond.value).toBe(84.2);
  });

  it("reports accurate attributionUrl and distinct benchmark counts per source", async () => {
    const engine = createSyncEngine({
      connectors: makeConnectors({
        epoch_ai: async () => [
          {
            source: "epoch_ai",
            sourceModelId: "m1",
            rawName: "Model 1",
            creator: "OpenAI",
            scores: [
              {
                metricKey: "swe_bench_verified",
                value: 70,
                unit: "%",
                sourceUrl: "https://epoch.ai/benchmarks",
              },
              {
                metricKey: "gpqa_diamond",
                value: 80,
                unit: "%",
                sourceUrl: "https://epoch.ai/benchmarks",
              },
            ],
          },
          {
            source: "epoch_ai",
            sourceModelId: "m2",
            rawName: "Model 2",
            creator: "Anthropic",
            scores: [
              {
                metricKey: "swe_bench_verified",
                value: 75,
                unit: "%",
                sourceUrl: "https://epoch.ai/benchmarks",
              },
            ],
          },
        ],
      }),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore: { read: async () => makeState() },
    });

    await engine.syncAll();

    const byId = new Map(engine.getStatus().map((s) => [s.id, s]));
    expect(byId.get("openrouter")?.attributionUrl).toBe("https://openrouter.ai");
    expect(byId.get("models_dev")?.attributionUrl).toBe("https://models.dev");
    expect(byId.get("epoch_ai")?.attributionUrl).toBe(
      "https://epoch.ai/benchmarks",
    );
    expect(byId.get("livebench")?.attributionUrl).toBe("https://livebench.ai");
    expect(byId.get("huggingface")?.attributionUrl).toBe(
      "https://huggingface.co/spaces/open-llm-leaderboard/open_llm_leaderboard",
    );
    expect(byId.get("artificial_analysis")?.attributionUrl).toBe(
      "https://artificialanalysis.ai",
    );

    expect(byId.get("epoch_ai")?.modelCount).toBe(2);
    expect(byId.get("epoch_ai")?.benchmarkCount).toBe(2);
    expect(byId.get("epoch_ai")?.lastSyncedAt).toBeTruthy();
  });

  it("preserves previously synced records if a subsequent single-source retry fails", async () => {
    const fetchOpenRouter = vi
      .fn<() => Promise<RawModelRecord[]>>()
      .mockResolvedValueOnce([
        {
          source: "openrouter",
          sourceModelId: "anthropic/claude-4-5-sonnet",
          rawName: "Claude 4.5 Sonnet",
          creator: "Anthropic",
          contextLength: 200000,
          scores: [],
        },
      ])
      .mockRejectedValueOnce(new Error("Gateway timeout"));

    const engine = createSyncEngine({
      connectors: makeConnectors({ openrouter: fetchOpenRouter }),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore: { read: async () => makeState() },
    });

    await engine.syncSource("openrouter");
    expect((await engine.getMergedCatalog()).models).toHaveLength(1);

    await engine.syncSource("openrouter");
    const status = engine.getStatus().find((s) => s.id === "openrouter");
    expect(status?.state).toBe("error");
    expect(status?.error).toContain("Gateway timeout");
    expect(status?.modelCount).toBe(1);
    expect((await engine.getMergedCatalog()).models).toHaveLength(1);
  });

  it("coalesces concurrent syncAll calls and reports syncing state while active", async () => {
    let resolveOpenRouter!: (records: RawModelRecord[]) => void;
    const openRouterGate = new Promise<RawModelRecord[]>((resolve) => {
      resolveOpenRouter = resolve;
    });
    const fetchOpenRouter = vi
      .fn<() => Promise<RawModelRecord[]>>()
      .mockReturnValueOnce(openRouterGate)
      .mockResolvedValueOnce([]);

    const engine = createSyncEngine({
      connectors: makeConnectors({ openrouter: fetchOpenRouter }),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore: { read: async () => makeState() },
    });

    const p1 = engine.syncAll();
    const p2 = engine.syncAll();

    expect(engine.getStatus().find((s) => s.id === "openrouter")?.state).toBe(
      "syncing",
    );

    resolveOpenRouter([
      {
        source: "openrouter",
        sourceModelId: "openai/gpt-5",
        rawName: "GPT-5",
        creator: "OpenAI",
        scores: [],
      },
    ]);

    await Promise.all([p1, p2]);
    expect(fetchOpenRouter).toHaveBeenCalledTimes(1);
    expect(engine.getStatus().find((s) => s.id === "openrouter")?.state).toBe(
      "ready",
    );

    // Subsequent syncAll after settlement runs fresh
    await engine.syncAll();
    expect(fetchOpenRouter).toHaveBeenCalledTimes(2);
  });

  it("skips artificial_analysis when unkeyed, syncs when keyed, clears stale data on key removal, and redacts key in errors", async () => {
    let currentKey: string | undefined;
    const fetchAa = vi
      .fn<(apiKey: string) => Promise<RawModelRecord[]>>()
      .mockResolvedValueOnce([
        {
          source: "artificial_analysis",
          sourceModelId: "aa-only-model",
          rawName: "AA Exclusive",
          creator: "Acme",
          scores: [
            {
              metricKey: "aa_intelligence_index",
              value: 74.5,
              unit: "index",
              sourceUrl: "https://artificialanalysis.ai/models/aa-exclusive",
            },
          ],
        },
      ])
      .mockRejectedValueOnce(
        new Error("Upstream rejected x-api-key aa_secret_987654321"),
      );

    const engine = createSyncEngine({
      connectors: makeConnectors({ artificial_analysis: fetchAa }),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore: {
        read: async () =>
          makeState({
            settings: {
              theme: "dark",
              defaultShowSparse: false,
              ...(currentKey !== undefined ? { aaApiKey: currentKey } : {}),
            },
          }),
      },
    });

    // 1. Initial sync without AA key: skipped cleanly as pending
    await engine.syncAll();
    expect(fetchAa).not.toHaveBeenCalled();
    expect(
      engine.getStatus().find((s) => s.id === "artificial_analysis"),
    ).toMatchObject({
      state: "pending",
      modelCount: 0,
      benchmarkCount: 0,
      lastSyncedAt: null,
      error: null,
    });
    expect((await engine.getMergedCatalog()).models).toHaveLength(0);

    // 2. User sets AA key and triggers single-source sync
    currentKey = "aa_secret_987654321";
    await engine.syncSource("artificial_analysis");
    expect(fetchAa).toHaveBeenCalledWith("aa_secret_987654321");
    expect(
      engine.getStatus().find((s) => s.id === "artificial_analysis")?.state,
    ).toBe("ready");
    expect(
      engine.getStatus().find((s) => s.id === "artificial_analysis")
        ?.modelCount,
    ).toBe(1);
    expect((await engine.getMergedCatalog()).models).toHaveLength(1);

    // 3. Error redacts AA key if thrown
    await engine.syncSource("artificial_analysis");
    const aaError = engine
      .getStatus()
      .find((s) => s.id === "artificial_analysis");
    expect(aaError?.state).toBe("error");
    expect(aaError?.error).not.toContain("aa_secret_987654321");

    // 4. User removes AA key -> stale AA records cleared and status returns to pending
    currentKey = undefined;
    await engine.syncSource("artificial_analysis");
    expect(fetchAa).toHaveBeenCalledTimes(2);
    expect(
      engine.getStatus().find((s) => s.id === "artificial_analysis"),
    ).toMatchObject({
      state: "pending",
      modelCount: 0,
      benchmarkCount: 0,
      lastSyncedAt: null,
      error: null,
    });
    expect((await engine.getMergedCatalog()).models).toHaveLength(0);
  });

  it("hydrates pinnedHfModels via fetchPinnedHf during sync and deduplicates overlaps", async () => {
    const topModel: RawModelRecord = {
      source: "huggingface",
      sourceModelId: "Qwen/Qwen3-32B",
      rawName: "Qwen3-32B",
      creator: "Qwen",
      hfRepoId: "Qwen/Qwen3-32B",
      isOpenWeights: true,
      scores: [
        {
          metricKey: "mmlu_pro",
          value: 68.5,
          unit: "%",
          sourceUrl: "https://huggingface.co/Qwen/Qwen3-32B",
        },
      ],
    };
    const deepModel: RawModelRecord = {
      source: "huggingface",
      sourceModelId: "community/deep-tune-7b",
      rawName: "deep-tune-7b",
      creator: "community",
      hfRepoId: "community/deep-tune-7b",
      isOpenWeights: true,
      scores: [
        {
          metricKey: "mmlu_pro",
          value: 54.1,
          unit: "%",
          sourceUrl: "https://huggingface.co/community/deep-tune-7b",
        },
      ],
    };

    const fetchPinnedHf = vi
      .fn<(hfIds: string[]) => Promise<RawModelRecord[]>>()
      .mockResolvedValue([topModel, deepModel]);

    const engine = createSyncEngine({
      connectors: makeConnectors({
        huggingface: async () => [topModel],
      }),
      fetchPinnedHf,
      userStateStore: {
        read: async () =>
          makeState({
            pinnedHfModels: [
              {
                modelId: "community/deep-tune-7b::default",
                hfRepoId: "community/deep-tune-7b",
                lastReferencedAt: "2026-12-06T00:00:00Z",
              },
            ],
          }),
      },
    });

    await engine.syncSource("huggingface");
    expect(fetchPinnedHf).toHaveBeenCalledWith(["community/deep-tune-7b"]);

    const hfStatus = engine.getStatus().find((s) => s.id === "huggingface");
    expect(hfStatus?.state).toBe("ready");
    expect(hfStatus?.modelCount).toBe(2);

    const catalog = await engine.getMergedCatalog();
    const pinned = catalog.models.find(
      (m) => m.hfRepoId === "community/deep-tune-7b",
    );
    const top = catalog.models.find((m) => m.hfRepoId === "Qwen/Qwen3-32B");

    expect(pinned?.isPinnedHf).toBe(true);
    expect(top?.isPinnedHf).toBeUndefined();
    expect(top?.metrics.mmlu_pro.observations).toHaveLength(1);
  });

  it("imports HF records on demand with inherited specs and catalog normalization, and reflects dynamic user state updates", async () => {
    let userState = makeState();
    const engine = createSyncEngine({
      connectors: makeConnectors({
        openrouter: async () => [
          {
            source: "openrouter",
            sourceModelId: "qwen/qwen-3-8b",
            rawName: "Qwen 3 8B",
            creator: "Qwen",
            contextLength: 131072,
            pricing: { inputPer1M: 0.2, outputPer1M: 0.6 },
            scores: [],
          },
        ],
      }),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore: {
        read: async () => userState,
      },
    });

    await engine.syncAll();

    // Import an HF record matching OpenRouter family + a deeper standalone HF model
    const imported = await engine.importHfRecords([
      {
        source: "huggingface",
        sourceModelId: "Qwen/Qwen-3-8B",
        rawName: "Qwen-3-8B",
        creator: "Qwen",
        hfRepoId: "Qwen/Qwen-3-8B",
        isOpenWeights: true,
        scores: [
          {
            metricKey: "ifeval",
            value: 81.2,
            unit: "%",
            sourceUrl: "https://huggingface.co/Qwen/Qwen-3-8B",
          },
        ],
      },
      {
        source: "huggingface",
        sourceModelId: "org/deep-finetune",
        rawName: "Deep Finetune",
        creator: "Org",
        hfRepoId: "org/deep-finetune",
        isOpenWeights: true,
        scores: [
          {
            metricKey: "ifeval",
            value: 62.0,
            unit: "%",
            sourceUrl: "https://huggingface.co/org/deep-finetune",
          },
        ],
      },
    ]);

    expect(imported).toHaveLength(2);
    const qwenImported = imported.find(
      (m) => m.hfRepoId === "Qwen/Qwen-3-8B",
    );
    expect(qwenImported?.id).toBe("qwen/qwen-3-8b::default");
    expect(qwenImported?.contextLength).toBe(131072);
    expect(qwenImported?.metrics.input_price_per_1m.value).toBe(0.2);
    expect(qwenImported?.metrics.ifeval.normalized).toBe(81.2);
    expect(qwenImported?.isPinnedHf).toBe(true);

    // Importing a third model later returns ONLY the newly imported model
    const secondImport = await engine.importHfRecords([
      {
        source: "huggingface",
        sourceModelId: "org/another-deep",
        rawName: "Another Deep",
        creator: "Org",
        hfRepoId: "org/another-deep",
        isOpenWeights: true,
        scores: [
          {
            metricKey: "ifeval",
            value: 55.0,
            unit: "%",
            sourceUrl: "https://huggingface.co/org/another-deep",
          },
        ],
      },
    ]);
    expect(secondImport).toHaveLength(1);
    expect(secondImport[0].hfRepoId).toBe("org/another-deep");

    // Dynamic user customModels and scoreOverrides merge at read time
    userState = makeState({
      customModels: [
        {
          id: "custom/my-model",
          name: "My Custom Model",
          creator: "Acme",
          variant: null,
          isOpenWeights: false,
          specs: { contextLength: 64000, inputPricePer1M: 2, outputPricePer1M: 8 },
          createdAt: "2026-12-06T00:00:00Z",
        },
      ],
      scoreOverrides: [
        {
          modelId: "org/deep-finetune::default",
          metricKey: "ifeval",
          value: 90.5,
          note: "Re-evaluated locally",
          updatedAt: "2026-12-06T01:00:00Z",
        },
      ],
    });

    const merged = await engine.getMergedCatalog();
    expect(CatalogResponseSchema.parse(merged).models.length).toBeGreaterThan(0);
    expect(merged.models.find((m) => m.id === "custom/my-model")?.isCustom).toBe(
      true,
    );
    const overridden = merged.models.find(
      (m) => m.id === "org/deep-finetune::default",
    );
    expect(overridden?.metrics.ifeval.value).toBe(90.5);
    expect(overridden?.metrics.ifeval.isOverridden).toBe(true);
    expect(overridden?.metrics.ifeval.normalized).toBe(90.5);
  });

  it("coalesces concurrent syncSource calls and picks up AA key changes made while AA sync is in flight", async () => {
    let resolveOr!: (records: RawModelRecord[]) => void;
    const fetchOpenRouter = vi
      .fn<() => Promise<RawModelRecord[]>>()
      .mockReturnValueOnce(
        new Promise<RawModelRecord[]>((resolve) => {
          resolveOr = resolve;
        }),
      );

    let aaKey: string | undefined = "aa_first_key_1234";
    let resolveFirstAa!: (records: RawModelRecord[]) => void;
    const fetchAa = vi
      .fn<(apiKey: string) => Promise<RawModelRecord[]>>()
      .mockReturnValueOnce(
        new Promise<RawModelRecord[]>((resolve) => {
          resolveFirstAa = resolve;
        }),
      )
      .mockResolvedValueOnce([
        {
          source: "artificial_analysis",
          sourceModelId: "aa-new",
          rawName: "AA New Key Model",
          creator: "Acme",
          scores: [
            {
              metricKey: "aa_intelligence_index",
              value: 88,
              unit: "index",
              sourceUrl: "https://artificialanalysis.ai/models/aa-new",
            },
          ],
        },
      ]);

    const engine = createSyncEngine({
      connectors: makeConnectors({
        openrouter: fetchOpenRouter,
        artificial_analysis: fetchAa,
      }),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore: {
        read: async () =>
          makeState({
            settings: {
              theme: "dark",
              defaultShowSparse: false,
              ...(aaKey ? { aaApiKey: aaKey } : {}),
            },
          }),
      },
    });

    // Concurrent calls for the same non-AA source coalesce to 1 connector call
    const or1 = engine.syncSource("openrouter");
    const or2 = engine.syncSource("openrouter");
    resolveOr([]);
    await Promise.all([or1, or2]);
    expect(fetchOpenRouter).toHaveBeenCalledTimes(1);

    // Concurrent AA syncs: second call arrives after key changed to a new key
    const aa1 = engine.syncSource("artificial_analysis");
    await Promise.resolve();
    aaKey = "aa_second_key_5678";
    const aa2 = engine.syncSource("artificial_analysis");

    resolveFirstAa([
      {
        source: "artificial_analysis",
        sourceModelId: "aa-old",
        rawName: "AA Old Key Model",
        creator: "Acme",
        scores: [],
      },
    ]);
    await Promise.all([aa1, aa2]);

    expect(fetchAa).toHaveBeenCalledTimes(2);
    expect(fetchAa).toHaveBeenNthCalledWith(1, "aa_first_key_1234");
    expect(fetchAa).toHaveBeenNthCalledWith(2, "aa_second_key_5678");
    const models = (await engine.getMergedCatalog()).models;
    expect(models.map((m) => m.name)).toEqual(["AA New Key Model"]);

    // user_custom syncSource is a clean no-op
    await engine.syncSource("user_custom");
    expect(engine.getStatus()).toHaveLength(6);
  });

  it("keeps latest score without duplicating observations when re-importing an existing HF record or syncing after import", async () => {
    let hfScore = 60;
    const engine = createSyncEngine({
      connectors: makeConnectors({
        huggingface: async () => [
          {
            source: "huggingface",
            sourceModelId: "org/hf-model",
            rawName: "hf-model",
            creator: "Org",
            hfRepoId: "org/hf-model",
            isOpenWeights: true,
            scores: [
              {
                metricKey: "ifeval",
                value: hfScore,
                unit: "%",
                sourceUrl: "https://huggingface.co/org/hf-model",
              },
            ],
          },
        ],
        epoch_ai: async () => [
          {
            source: "epoch_ai",
            sourceModelId: "hf-model_high",
            rawName: "hf-model (high)",
            creator: "Org",
            scores: [
              {
                metricKey: "gpqa_diamond",
                value: 72,
                unit: "%",
                sourceUrl: "https://epoch.ai/benchmarks",
              },
            ],
          },
        ],
      }),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore: { read: async () => makeState() },
    });

    await engine.syncAll();

    // Importing updated record for same HF repo wins over older sync and does not match the Epoch AI effort variant
    const imported = await engine.importHfRecords([
      {
        source: "huggingface",
        sourceModelId: "org/hf-model",
        rawName: "hf-model",
        creator: "Org",
        hfRepoId: "org/hf-model",
        isOpenWeights: true,
        scores: [
          {
            metricKey: "ifeval",
            value: 65,
            unit: "%",
            sourceUrl: "https://huggingface.co/org/hf-model",
          },
        ],
      },
    ]);

    expect(imported).toHaveLength(1);
    expect(imported[0].variant).toBeNull();
    expect(imported[0].metrics.ifeval.value).toBe(65);
    expect(imported[0].metrics.ifeval.observations).toHaveLength(1);

    const catalogAfterImport = await engine.getMergedCatalog();
    const highVariant = catalogAfterImport.models.find(
      (m) => m.variant === "high",
    );
    expect(highVariant?.isPinnedHf).toBeUndefined();

    // Subsequent HF sync refreshes imported record cleanly without duplicating observations
    hfScore = 71;
    await engine.syncSource("huggingface");
    const catalogAfterResync = await engine.getMergedCatalog();
    const base = catalogAfterResync.models.find((m) => m.variant === null);
    expect(base?.metrics.ifeval.value).toBe(71);
    expect(base?.metrics.ifeval.observations).toHaveLength(1);
  });

  it("isolates userStateStore.read() failures during chained AA sync instead of rejecting", async () => {
    let resolveFirstAa!: (records: RawModelRecord[]) => void;
    const fetchAa = vi
      .fn<(apiKey: string) => Promise<RawModelRecord[]>>()
      .mockReturnValueOnce(
        new Promise<RawModelRecord[]>((resolve) => {
          resolveFirstAa = resolve;
        }),
      );
    const read = vi
      .fn<() => Promise<UserState>>()
      .mockResolvedValueOnce(
        makeState({
          settings: {
            theme: "dark",
            defaultShowSparse: false,
            aaApiKey: "aa_first_key_1234",
          },
        }),
      )
      .mockRejectedValueOnce(new Error("Corrupt user-state.json"));

    const engine = createSyncEngine({
      connectors: makeConnectors({ artificial_analysis: fetchAa }),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore: { read },
    });

    const aa1 = engine.syncSource("artificial_analysis");
    await Promise.resolve();
    const aa2 = engine.syncSource("artificial_analysis");

    resolveFirstAa([]);
    await expect(Promise.all([aa1, aa2])).resolves.toEqual([
      undefined,
      undefined,
    ]);

    const aaStatus = engine
      .getStatus()
      .find((s) => s.id === "artificial_analysis");
    expect(aaStatus?.state).toBe("error");
    expect(aaStatus?.error).toContain("Corrupt user-state.json");
  });
});
