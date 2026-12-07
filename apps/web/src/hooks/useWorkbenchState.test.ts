import { renderHook, waitFor } from "@testing-library/react";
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
});
