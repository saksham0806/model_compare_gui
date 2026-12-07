import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanonicalModel, PublicSettings, SyncSourceStatus } from "@model-compare/shared";
import {
  shouldContinuePolling,
  useWorkbenchState,
} from "./useWorkbenchState.js";

function makeStatus(
  id: SyncSourceStatus["id"],
  state: SyncSourceStatus["state"],
): SyncSourceStatus {
  return {
    id,
    label: id,
    state,
    modelCount: state === "ready" ? 10 : 0,
    benchmarkCount: state === "ready" ? 2 : 0,
    lastSyncedAt: state === "ready" ? "2026-12-06T00:00:00Z" : null,
    error: state === "error" ? "Failed" : null,
    attributionUrl: "https://example.com",
  };
}

describe("shouldContinuePolling", () => {
  it("stops polling when all active sources settled and only unconfigured AA is pending", () => {
    const statuses = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "ready"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "error"),
      makeStatus("artificial_analysis", "pending"),
    ];
    expect(shouldContinuePolling(statuses, false)).toBe(false);
    expect(shouldContinuePolling(statuses, true)).toBe(true);
  });

  it("keeps polling while any source is syncing or an active source is pending", () => {
    const syncing = [
      makeStatus("openrouter", "ready"),
      makeStatus("epoch_ai", "syncing"),
      makeStatus("artificial_analysis", "pending"),
    ];
    expect(shouldContinuePolling(syncing, false)).toBe(true);

    const activePending = [
      makeStatus("openrouter", "ready"),
      makeStatus("livebench", "pending"),
      makeStatus("artificial_analysis", "pending"),
    ];
    expect(shouldContinuePolling(activePending, false)).toBe(true);
  });
});

describe("useWorkbenchState", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("polls every 750ms while syncing, refreshes catalog incrementally, and auto-seeds up to 4 flagship models when pools are empty", async () => {
    let statusChecks = 0;
    const settledStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "ready"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "ready"),
      makeStatus("artificial_analysis", "pending"),
    ];
    const initialStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "syncing"),
      makeStatus("epoch_ai", "pending"),
      makeStatus("livebench", "pending"),
      makeStatus("huggingface", "pending"),
      makeStatus("artificial_analysis", "pending"),
    ];

    const models: CanonicalModel[] = [
      {
        id: "anthropic/claude-4.5",
        familyId: "anthropic/claude-4.5",
        name: "Claude 4.5",
        creator: "Anthropic",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        releaseDate: "2025-10-01",
        metrics: {
          gpqa_diamond: {
            value: 82,
            normalized: 82,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
      {
        id: "openai/gpt-5",
        familyId: "openai/gpt-5",
        name: "GPT-5",
        creator: "OpenAI",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        releaseDate: "2025-09-01",
        metrics: {
          gpqa_diamond: {
            value: 84,
            normalized: 84,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
    ];

    const settings: PublicSettings = {
      theme: "dark",
      defaultShowSparse: false,
      hasAaApiKey: false,
      aaApiKeyMasked: null,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/sync/status") {
        statusChecks += 1;
        const syncSources = statusChecks === 1 ? initialStatuses : settledStatuses;
        return new Response(JSON.stringify({ syncSources }), { status: 200 });
      }
      if (url === "/api/settings") {
        return new Response(JSON.stringify(settings), { status: 200 });
      }
      if (url === "/api/pools" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ pools: [] }), { status: 200 });
      }
      if (url === "/api/pools" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          name: string;
          modelIds: string[];
          baselineModelId: string | null;
          isActive: boolean;
        };
        return new Response(
          JSON.stringify({
            pool: {
              id: "pool-1",
              ...body,
              createdAt: "2026-12-06T00:00:00Z",
              updatedAt: "2026-12-06T00:00:00Z",
            },
          }),
          { status: 201 },
        );
      }
      if (url === "/api/models") {
        const currentModels = statusChecks >= 2 ? models : [models[0]];
        return new Response(
          JSON.stringify({
            models: currentModels,
            metrics: [],
            syncSources: statusChecks >= 2 ? settledStatuses : initialStatuses,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected ${url}` }), {
        status: 404,
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useWorkbenchState({ pollIntervalMs: 30 }));

    await waitFor(() => {
      expect(statusChecks).toBeGreaterThanOrEqual(2);
      expect(result.current.poolIds).toEqual([
        "anthropic/claude-4.5",
        "openai/gpt-5",
      ]);
    });
  });

  it("recovers polling after a transient sync status failure and stops once active sources settle", async () => {
    let statusCalls = 0;
    const syncingStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "syncing"),
      makeStatus("models_dev", "ready"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "ready"),
      makeStatus("artificial_analysis", "pending"),
    ];
    const settledStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "ready"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "ready"),
      makeStatus("artificial_analysis", "pending"),
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/sync/status") {
        statusCalls += 1;
        if (statusCalls === 2) {
          return new Response(JSON.stringify({ error: "Temporary glitch" }), {
            status: 503,
          });
        }
        const syncSources = statusCalls >= 3 ? settledStatuses : syncingStatuses;
        return new Response(JSON.stringify({ syncSources }), { status: 200 });
      }
      if (url === "/api/settings") {
        return new Response(
          JSON.stringify({
            theme: "dark",
            defaultShowSparse: false,
            hasAaApiKey: false,
            aaApiKeyMasked: null,
          }),
          { status: 200 },
        );
      }
      if (url === "/api/pools") {
        return new Response(
          JSON.stringify({
            pools: [
              {
                id: "existing-pool",
                name: "Saved",
                modelIds: ["m1"],
                baselineModelId: null,
                isActive: true,
                createdAt: "2026-12-06T00:00:00Z",
                updatedAt: "2026-12-06T00:00:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "/api/models") {
        return new Response(
          JSON.stringify({
            models: [],
            metrics: [],
            syncSources: statusCalls >= 3 ? settledStatuses : syncingStatuses,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected ${url}` }), {
        status: 404,
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useWorkbenchState({ pollIntervalMs: 25 }));

    await waitFor(() => {
      expect(statusCalls).toBeGreaterThanOrEqual(3);
      expect(result.current.isSyncing).toBe(false);
      expect(result.current.error).toBeNull();
    });
  });

  it("persists pre-sync + Pool edits via createPool and skips auto-seeding once edited", async () => {
    let syncSettled = false;
    const syncingStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "syncing"),
      makeStatus("epoch_ai", "pending"),
      makeStatus("livebench", "pending"),
      makeStatus("huggingface", "pending"),
      makeStatus("artificial_analysis", "pending"),
    ];
    const settledStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "ready"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "ready"),
      makeStatus("artificial_analysis", "pending"),
    ];

    const models: CanonicalModel[] = [
      {
        id: "m1",
        familyId: "m1",
        name: "Claude 4.5",
        creator: "Anthropic",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        releaseDate: "2025-10-01",
        metrics: {
          gpqa_diamond: {
            value: 80,
            normalized: 80,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
      {
        id: "m2",
        familyId: "m2",
        name: "GPT-5",
        creator: "OpenAI",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        releaseDate: "2025-11-01",
        metrics: {
          gpqa_diamond: {
            value: 84,
            normalized: 84,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
    ];

    const createdPools: Array<{ name: string; modelIds: string[]; isActive: boolean }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/sync/status") {
        return new Response(
          JSON.stringify({
            syncSources: syncSettled ? settledStatuses : syncingStatuses,
          }),
          { status: 200 },
        );
      }
      if (url === "/api/settings") {
        return new Response(
          JSON.stringify({
            theme: "dark",
            defaultShowSparse: false,
            hasAaApiKey: false,
            aaApiKeyMasked: null,
          }),
          { status: 200 },
        );
      }
      if (url === "/api/pools" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ pools: [] }), { status: 200 });
      }
      if (url === "/api/pools" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          name: string;
          modelIds: string[];
          baselineModelId?: string | null;
          isActive: boolean;
        };
        createdPools.push({
          name: body.name,
          modelIds: body.modelIds,
          isActive: body.isActive,
        });
        return new Response(
          JSON.stringify({
            pool: {
              id: "pool-presync",
              name: body.name,
              modelIds: body.modelIds,
              baselineModelId: body.baselineModelId ?? null,
              isActive: body.isActive,
              createdAt: "2026-12-06T00:00:00Z",
              updatedAt: "2026-12-06T00:00:00Z",
            },
          }),
          { status: 201 },
        );
      }
      if (url === "/api/models") {
        return new Response(
          JSON.stringify({
            models,
            metrics: [],
            syncSources: syncSettled ? settledStatuses : syncingStatuses,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected ${url}` }), {
        status: 404,
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useWorkbenchState({ pollIntervalMs: 30 }));
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.isSyncing).toBe(true);

    await act(async () => {
      await result.current.togglePoolModel("m1");
    });

    expect(createdPools).toHaveLength(1);
    expect(createdPools[0]).toEqual({
      name: "Active Pool",
      modelIds: ["m1"],
      isActive: true,
    });
    expect(result.current.activePoolId).toBe("pool-presync");
    expect(result.current.poolIds).toEqual(["m1"]);

    // Even after sync settles, user's pre-sync selection must not be overwritten by auto-seed
    syncSettled = true;
    await waitFor(() => {
      expect(result.current.isSyncing).toBe(false);
    });
    expect(result.current.poolIds).toEqual(["m1"]);
    expect(createdPools).toHaveLength(1);
  });

  it("coalesces + Pool edits onto an in-flight auto-seed createPool without dropping the user edit", async () => {
    const settledStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "ready"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "ready"),
      makeStatus("artificial_analysis", "pending"),
    ];

    const models: CanonicalModel[] = [
      {
        id: "m1",
        familyId: "m1",
        name: "Claude 4.5",
        creator: "Anthropic",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        releaseDate: "2025-10-01",
        metrics: {
          gpqa_diamond: {
            value: 80,
            normalized: 80,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
      {
        id: "m2",
        familyId: "m2",
        name: "GPT-5",
        creator: "OpenAI",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        releaseDate: "2025-11-01",
        metrics: {
          gpqa_diamond: {
            value: 84,
            normalized: 84,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
      {
        id: "m3",
        familyId: "m3",
        name: "DeepSeek V3",
        creator: "DeepSeek",
        variant: null,
        isOpenWeights: true,
        isCustom: false,
        releaseDate: "2025-01-01",
        metrics: {},
      },
    ];

    let resolveSeedCreate!: (response: Response) => void;
    const seedCreatePending = new Promise<Response>((resolve) => {
      resolveSeedCreate = resolve;
    });
    let seedCreateBody: { modelIds: string[] } | null = null;
    const patchCalls: Array<{ id: string; modelIds: string[] }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/sync/status") {
        return new Response(JSON.stringify({ syncSources: settledStatuses }), {
          status: 200,
        });
      }
      if (url === "/api/settings") {
        return new Response(
          JSON.stringify({
            theme: "dark",
            defaultShowSparse: false,
            hasAaApiKey: false,
            aaApiKeyMasked: null,
          }),
          { status: 200 },
        );
      }
      if (url === "/api/pools" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ pools: [] }), { status: 200 });
      }
      if (url === "/api/pools" && init?.method === "POST") {
        seedCreateBody = JSON.parse(String(init.body)) as { modelIds: string[] };
        return seedCreatePending;
      }
      if (url === "/api/pools/pool-seed" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { modelIds: string[] };
        patchCalls.push({ id: "pool-seed", modelIds: body.modelIds });
        return new Response(
          JSON.stringify({
            pool: {
              id: "pool-seed",
              name: "Flagship Mix",
              modelIds: body.modelIds,
              baselineModelId: null,
              isActive: true,
              createdAt: "2026-12-06T00:00:00Z",
              updatedAt: "2026-12-06T00:00:01Z",
            },
          }),
          { status: 200 },
        );
      }
      if (url === "/api/models") {
        return new Response(
          JSON.stringify({ models, metrics: [], syncSources: settledStatuses }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected ${url}` }), {
        status: 404,
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useWorkbenchState({ pollIntervalMs: 25 }));

    // Wait until auto-seed has kicked off its POST /api/pools
    await waitFor(() => {
      expect(seedCreateBody).not.toBeNull();
    });

    // User clicks + Pool on m3 BEFORE auto-seed's POST /api/pools resolves
    let togglePromise!: Promise<void>;
    act(() => {
      togglePromise = result.current.togglePoolModel("m3");
    });

    // Now resolve the auto-seed POST /api/pools
    await act(async () => {
      resolveSeedCreate(
        new Response(
          JSON.stringify({
            pool: {
              id: "pool-seed",
              name: "Flagship Mix",
              modelIds: seedCreateBody!.modelIds,
              baselineModelId: null,
              isActive: true,
              createdAt: "2026-12-06T00:00:00Z",
              updatedAt: "2026-12-06T00:00:00Z",
            },
          }),
          { status: 201 },
        ),
      );
      await togglePromise;
    });

    expect(patchCalls).toEqual([
      { id: "pool-seed", modelIds: ["m2", "m1", "m3"] },
    ]);
    expect(result.current.activePoolId).toBe("pool-seed");
    expect(result.current.poolIds).toEqual(["m2", "m1", "m3"]);
  });

  it("resets active pool state on deletePreset and creates a fresh active pool on subsequent + Pool", async () => {
    const settledStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "ready"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "ready"),
      makeStatus("artificial_analysis", "pending"),
    ];
    const models: CanonicalModel[] = [
      {
        id: "m1",
        familyId: "m1",
        name: "Model 1",
        creator: "Anthropic",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        metrics: {},
      },
      {
        id: "m2",
        familyId: "m2",
        name: "Model 2",
        creator: "OpenAI",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        metrics: {},
      },
    ];

    const deletedIds: string[] = [];
    const createdPools: Array<{ name: string; modelIds: string[]; isActive: boolean }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/sync/status") {
        return new Response(JSON.stringify({ syncSources: settledStatuses }), {
          status: 200,
        });
      }
      if (url === "/api/settings") {
        return new Response(
          JSON.stringify({
            theme: "dark",
            defaultShowSparse: false,
            hasAaApiKey: false,
            aaApiKeyMasked: null,
          }),
          { status: 200 },
        );
      }
      if (url === "/api/pools" && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            pools: [
              {
                id: "pool-existing",
                name: "Saved Pool",
                modelIds: ["m1"],
                baselineModelId: "m1",
                isActive: true,
                createdAt: "2026-12-06T00:00:00Z",
                updatedAt: "2026-12-06T00:00:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "/api/pools/pool-existing" && init?.method === "DELETE") {
        deletedIds.push("pool-existing");
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }
      if (url === "/api/pools" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          name: string;
          modelIds: string[];
          baselineModelId?: string | null;
          isActive: boolean;
        };
        createdPools.push({
          name: body.name,
          modelIds: body.modelIds,
          isActive: body.isActive,
        });
        return new Response(
          JSON.stringify({
            pool: {
              id: "pool-new",
              name: body.name,
              modelIds: body.modelIds,
              baselineModelId: body.baselineModelId ?? null,
              isActive: body.isActive,
              createdAt: "2026-12-06T00:00:00Z",
              updatedAt: "2026-12-06T00:00:00Z",
            },
          }),
          { status: 201 },
        );
      }
      if (url === "/api/models") {
        return new Response(
          JSON.stringify({ models, metrics: [], syncSources: settledStatuses }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected ${url}` }), {
        status: 404,
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useWorkbenchState({ pollIntervalMs: 25 }));

    await waitFor(() => {
      expect(result.current.activePoolId).toBe("pool-existing");
    });

    await act(async () => {
      await result.current.deletePreset("pool-existing");
    });

    expect(deletedIds).toEqual(["pool-existing"]);
    expect(result.current.activePoolId).toBeNull();
    expect(result.current.poolIds).toEqual([]);
    expect(result.current.baselineModelId).toBeNull();
    expect(createdPools).toHaveLength(0);

    await act(async () => {
      await result.current.togglePoolModel("m2");
    });

    expect(createdPools).toEqual([
      { name: "Active Pool", modelIds: ["m2"], isActive: true },
    ]);
    expect(result.current.activePoolId).toBe("pool-new");
    expect(result.current.poolIds).toEqual(["m2"]);
  });

  it("waits for Artificial Analysis to clear and refreshes catalog when aaApiKey is cleared", async () => {
    let keyCleared = false;
    let statusChecksAfterClear = 0;

    const aaReadyStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "ready"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "ready"),
      makeStatus("artificial_analysis", "ready"),
    ];
    const aaPendingStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "ready"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "ready"),
      makeStatus("artificial_analysis", "pending"),
    ];

    const baseModel: CanonicalModel = {
      id: "m1",
      familyId: "m1",
      name: "Claude 4.5",
      creator: "Anthropic",
      variant: null,
      isOpenWeights: false,
      isCustom: false,
      metrics: {},
    };
    const aaModel: CanonicalModel = {
      id: "aa-only-model",
      familyId: "aa-only-model",
      name: "AA Exclusive",
      creator: "OpenAI",
      variant: null,
      isOpenWeights: false,
      isCustom: false,
      metrics: {
        aa_intelligence_index: {
          value: 88,
          normalized: 88,
          isInherited: false,
          isOverridden: false,
          observations: [],
        },
      },
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/sync/status") {
        if (!keyCleared) {
          return new Response(JSON.stringify({ syncSources: aaReadyStatuses }), {
            status: 200,
          });
        }
        statusChecksAfterClear += 1;
        // Simulate non-blocking PUT /api/settings where AA is still 'ready' on first check
        // before settling to 'pending' once clearSource completes
        const syncSources =
          statusChecksAfterClear >= 2 ? aaPendingStatuses : aaReadyStatuses;
        return new Response(JSON.stringify({ syncSources }), { status: 200 });
      }
      if (url === "/api/settings" && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            theme: "dark",
            defaultShowSparse: false,
            hasAaApiKey: true,
            aaApiKeyMasked: "aa_1...9999",
          }),
          { status: 200 },
        );
      }
      if (url === "/api/settings" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { aaApiKey?: string };
        if (body.aaApiKey === "") {
          keyCleared = true;
        }
        return new Response(
          JSON.stringify({
            theme: "dark",
            defaultShowSparse: false,
            hasAaApiKey: false,
            aaApiKeyMasked: null,
          }),
          { status: 200 },
        );
      }
      if (url === "/api/pools") {
        return new Response(
          JSON.stringify({
            pools: [
              {
                id: "pool-1",
                name: "Saved",
                modelIds: ["m1"],
                baselineModelId: null,
                isActive: true,
                createdAt: "2026-12-06T00:00:00Z",
                updatedAt: "2026-12-06T00:00:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "/api/models") {
        const settledAfterClear = keyCleared && statusChecksAfterClear >= 2;
        return new Response(
          JSON.stringify({
            models: settledAfterClear ? [baseModel] : [baseModel, aaModel],
            metrics: [],
            syncSources: settledAfterClear ? aaPendingStatuses : aaReadyStatuses,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected ${url}` }), {
        status: 404,
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useWorkbenchState({ pollIntervalMs: 20 }));

    await waitFor(() => {
      expect(result.current.models.map((m) => m.id)).toEqual([
        "m1",
        "aa-only-model",
      ]);
    });

    await act(async () => {
      await result.current.updateSettings({ aaApiKey: "" });
    });

    expect(result.current.settings.hasAaApiKey).toBe(false);
    expect(result.current.models.map((m) => m.id)).toEqual(["m1"]);
    expect(
      result.current.syncSources.find((s) => s.id === "artificial_analysis")
        ?.state,
    ).toBe("pending");
  });

  it("reconciles startup snapshot skew when getCatalog resolves syncing with partial models while concurrent getSyncStatus resolves ready", async () => {
    let catalogCalls = 0;
    const syncingStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "syncing"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "ready"),
      makeStatus("artificial_analysis", "pending"),
    ];
    const settledStatuses: SyncSourceStatus[] = [
      makeStatus("openrouter", "ready"),
      makeStatus("models_dev", "ready"),
      makeStatus("epoch_ai", "ready"),
      makeStatus("livebench", "ready"),
      makeStatus("huggingface", "ready"),
      makeStatus("artificial_analysis", "pending"),
    ];

    const model1: CanonicalModel = {
      id: "m1",
      familyId: "m1",
      name: "Claude 4.5",
      creator: "Anthropic",
      variant: null,
      isOpenWeights: false,
      isCustom: false,
      metrics: {},
    };
    const model2: CanonicalModel = {
      id: "m2",
      familyId: "m2",
      name: "GPT-5",
      creator: "OpenAI",
      variant: null,
      isOpenWeights: false,
      isCustom: false,
      metrics: {},
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/sync/status") {
        // Concurrent getSyncStatus sees the already-settled ready state
        return new Response(JSON.stringify({ syncSources: settledStatuses }), {
          status: 200,
        });
      }
      if (url === "/api/settings") {
        return new Response(
          JSON.stringify({
            theme: "dark",
            defaultShowSparse: false,
            hasAaApiKey: false,
            aaApiKeyMasked: null,
          }),
          { status: 200 },
        );
      }
      if (url === "/api/pools") {
        return new Response(
          JSON.stringify({
            pools: [
              {
                id: "pool-1",
                name: "Saved",
                modelIds: ["m1", "m2"],
                baselineModelId: null,
                isActive: true,
                createdAt: "2026-12-06T00:00:00Z",
                updatedAt: "2026-12-06T00:00:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "/api/models") {
        catalogCalls += 1;
        if (catalogCalls === 1) {
          return new Response(
            JSON.stringify({
              models: [model1],
              metrics: [],
              syncSources: syncingStatuses,
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            models: [model1, model2],
            metrics: [],
            syncSources: settledStatuses,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected ${url}` }), {
        status: 404,
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useWorkbenchState({ pollIntervalMs: 25 }));

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.isSyncing).toBe(false);
      expect(result.current.models).toHaveLength(2);
    });

    expect(catalogCalls).toBe(2);
    expect(result.current.models.map((m) => m.id)).toEqual(["m1", "m2"]);
  });
});
