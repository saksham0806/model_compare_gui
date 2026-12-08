import type {
  CanonicalModel,
  MetricDefinition,
  PoolPreset,
  PublicSettings,
  SyncSourceStatus,
} from "@model-compare/shared";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.js";

function makeSources(): SyncSourceStatus[] {
  return [
    {
      id: "openrouter",
      label: "OpenRouter",
      state: "ready",
      modelCount: 100,
      benchmarkCount: 0,
      lastSyncedAt: "2026-12-06T00:00:00Z",
      error: null,
      attributionUrl: "https://openrouter.ai",
    },
    {
      id: "models_dev",
      label: "Models.dev",
      state: "ready",
      modelCount: 80,
      benchmarkCount: 0,
      lastSyncedAt: "2026-12-06T00:00:00Z",
      error: null,
      attributionUrl: "https://models.dev",
    },
    {
      id: "epoch_ai",
      label: "Epoch AI",
      state: "ready",
      modelCount: 40,
      benchmarkCount: 6,
      lastSyncedAt: "2026-12-06T00:00:00Z",
      error: null,
      attributionUrl: "https://epoch.ai/benchmarks",
    },
    {
      id: "livebench",
      label: "LiveBench",
      state: "ready",
      modelCount: 55,
      benchmarkCount: 6,
      lastSyncedAt: "2026-12-06T00:00:00Z",
      error: null,
      attributionUrl: "https://livebench.ai",
    },
    {
      id: "huggingface",
      label: "Hugging Face",
      state: "ready",
      modelCount: 200,
      benchmarkCount: 7,
      lastSyncedAt: "2026-12-06T00:00:00Z",
      error: null,
      attributionUrl:
        "https://huggingface.co/spaces/open-llm-leaderboard/open_llm_leaderboard",
    },
    {
      id: "artificial_analysis",
      label: "Artificial Analysis",
      state: "pending",
      modelCount: 0,
      benchmarkCount: 0,
      lastSyncedAt: null,
      error: null,
      attributionUrl: "https://artificialanalysis.ai",
    },
  ];
}

describe("App workbench integration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("wires HeaderBar, CatalogSidebar, PoolTray, Matrix/Charts tabs, OverridePopover, CustomModelModal, Drawer, and Export", async () => {
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null);

    const metrics: MetricDefinition[] = [
      {
        key: "gpqa_diamond",
        label: "GPQA Diamond",
        category: "reasoning",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "swe_bench_verified",
        label: "SWE-bench Verified",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "input_price_per_1m",
        label: "Input Price",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
    ];

    let models: CanonicalModel[] = [
      {
        id: "anthropic/claude-4.5",
        familyId: "anthropic/claude-4.5",
        name: "Claude 4.5",
        creator: "Anthropic",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        contextLength: 200000,
        metrics: {
          gpqa_diamond: {
            value: 80,
            normalized: 80,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          swe_bench_verified: {
            value: 74,
            normalized: 74,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          input_price_per_1m: {
            value: 3,
            normalized: 70,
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
        contextLength: 400000,
        metrics: {
          gpqa_diamond: {
            value: 84,
            normalized: 84,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          swe_bench_verified: {
            value: 76,
            normalized: 76,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          input_price_per_1m: {
            value: 1.25,
            normalized: 90,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
    ];

    const pool: PoolPreset = {
      id: "pool-1",
      name: "Default Mix",
      modelIds: ["anthropic/claude-4.5", "openai/gpt-5"],
      baselineModelId: "anthropic/claude-4.5",
      isActive: true,
      createdAt: "2026-12-06T00:00:00Z",
      updatedAt: "2026-12-06T00:00:00Z",
    };

    const settings: PublicSettings = {
      theme: "dark",
      defaultShowSparse: false,
      hasAaApiKey: false,
      aaApiKeyMasked: null,
    };

    const sources = makeSources();
    const syncCalls: unknown[] = [];
    const overridePayloads: unknown[] = [];
    const poolUpdates: Array<Pick<PoolPreset, "modelIds" | "baselineModelId">> =
      [];

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";

        if (url === "/api/sync/status") {
          return new Response(JSON.stringify({ syncSources: sources }), {
            status: 200,
          });
        }
        if (url === "/api/settings" && method === "GET") {
          return new Response(JSON.stringify(settings), { status: 200 });
        }
        if (url === "/api/pools" && method === "GET") {
          return new Response(JSON.stringify({ pools: [pool] }), {
            status: 200,
          });
        }
        if (url === "/api/pools/pool-1" && method === "PATCH") {
          const body = JSON.parse(String(init?.body)) as Pick<
            PoolPreset,
            "modelIds" | "baselineModelId"
          >;
          poolUpdates.push(body);
          return new Response(JSON.stringify({ pool: { ...pool, ...body } }), {
            status: 200,
          });
        }
        if (url === "/api/models" && method === "GET") {
          return new Response(
            JSON.stringify({ models, metrics, syncSources: sources }),
            { status: 200 },
          );
        }
        if (url === "/api/score-overrides" && method === "PUT") {
          const body = JSON.parse(String(init?.body)) as {
            modelId: string;
            metricKey: string;
            value: number;
          };
          overridePayloads.push(body);
          models = models.map((m) =>
            m.id === body.modelId
              ? {
                  ...m,
                  metrics: {
                    ...m.metrics,
                    [body.metricKey]: {
                      value: body.value,
                      normalized: body.value,
                      isInherited: false,
                      isOverridden: true,
                      observations: [],
                    },
                  },
                }
              : m,
          );
          return new Response(
            JSON.stringify({
              override: {
                ...body,
                updatedAt: "2026-12-06T01:00:00Z",
              },
            }),
            { status: 200 },
          );
        }
        if (url === "/api/sync" && method === "POST") {
          syncCalls.push(JSON.parse(String(init?.body ?? "{}")));
          return new Response(JSON.stringify({ status: sources }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ error: `Unexpected ${url}` }), {
          status: 404,
        });
      },
    );

    vi.stubGlobal("fetch", fetchMock);
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    const createObjectUrlSpy = vi.fn().mockReturnValue("blob:mock-export");
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectUrlSpy,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectUrlSpy,
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    try {
      render(<App />);

      await waitFor(() => {
        expect(screen.getByText("5/5 Sources Live")).toBeTruthy();
        expect(screen.getByRole("table")).toBeTruthy();
      });

      // Switch to Charts tab and back to Matrix
      fireEvent.click(screen.getByRole("tab", { name: /Charts/i }));
      expect(screen.getByLabelText("Comparison Charts")).toBeTruthy();

      fireEvent.click(screen.getByRole("tab", { name: /Matrix/i }));
      expect(screen.getByRole("table")).toBeTruthy();

      // Open ScoreOverridePopover from ComparisonMatrix cell and save
      fireEvent.click(
        screen.getByRole("button", {
          name: /Edit GPQA Diamond score for Claude 4\.5/i,
        }),
      );
      fireEvent.change(screen.getByLabelText(/Override Score/i), {
        target: { value: "88.5" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Save Override/i }));

      await waitFor(() => {
        expect(overridePayloads).toEqual([
          {
            modelId: "anthropic/claude-4.5",
            metricKey: "gpqa_diamond",
            value: 88.5,
          },
        ]);
        expect(screen.getByText("88.5%")).toBeTruthy();
      });

      // Open CustomModelModal
      fireEvent.click(screen.getByRole("button", { name: /\+ Custom Model/i }));
      expect(
        screen.getByRole("dialog", { name: /Add Custom Model/i }),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Close modal/i }));

      // Open SourcesSettingsDrawer via header sync pill and trigger Retry
      fireEvent.click(screen.getByText("5/5 Sources Live"));
      expect(
        screen.getByRole("dialog", { name: /Sources and Settings/i }),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Retry Epoch AI/i }));
      await waitFor(() => {
        expect(syncCalls).toEqual([{ sourceId: "epoch_ai" }]);
      });
      fireEvent.click(
        screen.getByRole("button", { name: /Close Sources and Settings/i }),
      );

      // Export CSV triggers downloadTextFile
      fireEvent.click(screen.getByRole("button", { name: /Export/i }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Export CSV/i }));
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1);

      const matrix = within(screen.getByLabelText("Comparison Matrix"));
      const claudeColumn = matrix.getByRole("columnheader", {
        name: /Claude 4\.5/i,
      });
      fireEvent.click(
        within(claudeColumn).getByRole("button", { name: /Remove Claude 4\.5/i }),
      );

      await waitFor(() => {
        expect(
          matrix.queryByRole("columnheader", { name: /Claude 4\.5/i }),
        ).toBeNull();
        expect(
          matrix.getByRole("columnheader", { name: /GPT-5/i }),
        ).toBeTruthy();
        expect(poolUpdates).toEqual([
          { modelIds: ["openai/gpt-5"], baselineModelId: null },
        ]);
      });
    } finally {
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        writable: true,
        value: originalCreateObjectUrl,
      });
      Object.defineProperty(URL, "revokeObjectURL", {
        configurable: true,
        writable: true,
        value: originalRevokeObjectUrl,
      });
      getContextSpy.mockRestore();
    }
  });
});
