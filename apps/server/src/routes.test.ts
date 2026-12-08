import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CatalogResponseSchema,
  PublicSettingsSchema,
} from "@model-compare/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import type { RawModelRecord } from "./connectors/types.js";
import { createUserStateStore } from "./state/userStateStore.js";
import { createSyncEngine } from "./sync/syncEngine.js";

const tempDirs: string[] = [];

function createTempStateFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "mc-routes-test-"));
  tempDirs.push(dir);
  return join(dir, "user-state.json");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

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
    openrouter: vi.fn<() => Promise<RawModelRecord[]>>().mockResolvedValue([
      {
        source: "openrouter",
        sourceModelId: "openai/gpt-5",
        rawName: "GPT-5",
        creator: "OpenAI",
        contextLength: 400_000,
        pricing: { inputPer1M: 2.5, outputPer1M: 10 },
        scores: [],
      },
    ]),
    models_dev: vi.fn<() => Promise<RawModelRecord[]>>().mockResolvedValue([]),
    epoch_ai: vi.fn<() => Promise<RawModelRecord[]>>().mockResolvedValue([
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
    ]),
    livebench: vi.fn<() => Promise<RawModelRecord[]>>().mockResolvedValue([]),
    huggingface: vi.fn<() => Promise<RawModelRecord[]>>().mockResolvedValue([]),
    artificial_analysis: vi
      .fn<(apiKey: string) => Promise<RawModelRecord[]>>()
      .mockResolvedValue([]),
    ...overrides,
  };
}

function makeDeepHfRecord(
  repoId = "Qwen/Qwen2.5-72B-Instruct",
  rawName = "Qwen2.5-72B-Instruct",
): RawModelRecord {
  return {
    source: "huggingface",
    sourceModelId: repoId,
    rawName,
    creator: "Qwen",
    isOpenWeights: true,
    hfRepoId: repoId,
    parameterCount: 72,
    license: "apache-2.0",
    scores: [
      {
        metricKey: "mmlu_pro",
        value: 71.4,
        unit: "%",
        sourceUrl: `https://huggingface.co/${repoId}`,
      },
      {
        metricKey: "hf_average",
        value: 68.9,
        unit: "%",
        sourceUrl: `https://huggingface.co/${repoId}`,
      },
    ],
  };
}

describe("Hono REST API routes", () => {
  it("supports GET /api/sync/status, POST /api/sync (all and single source), and rejects invalid sourceId", async () => {
    const connectors = makeConnectors();
    const userStateStore = createUserStateStore(createTempStateFile());
    const syncEngine = createSyncEngine({
      connectors,
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore,
    });
    const app = createApp({
      userStateStore,
      syncEngine,
      searchHuggingFace: vi.fn().mockResolvedValue([]),
    });

    const initialStatusRes = await app.request("/api/sync/status");
    expect(initialStatusRes.status).toBe(200);
    const initialStatusBody = (await initialStatusRes.json()) as {
      syncSources: Array<{ id: string; state: string }>;
    };
    expect(initialStatusBody.syncSources).toHaveLength(6);
    expect(initialStatusBody.syncSources.every((s) => s.state === "pending")).toBe(
      true,
    );

    const syncAllRes = await app.request("/api/sync", { method: "POST" });
    expect(syncAllRes.status).toBe(200);
    const syncAllBody = (await syncAllRes.json()) as {
      status: Array<{ id: string; state: string }>;
    };
    expect(syncAllBody.status.find((s) => s.id === "openrouter")?.state).toBe(
      "ready",
    );
    expect(connectors.openrouter).toHaveBeenCalledTimes(1);
    expect(connectors.epoch_ai).toHaveBeenCalledTimes(1);

    const singleSyncRes = await app.request("/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceId: "epoch_ai" }),
    });
    expect(singleSyncRes.status).toBe(200);
    expect(connectors.epoch_ai).toHaveBeenCalledTimes(2);
    expect(connectors.openrouter).toHaveBeenCalledTimes(1);

    const invalidCustomRes = await app.request("/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceId: "user_custom" }),
    });
    expect(invalidCustomRes.status).toBe(400);

    const invalidSourceRes = await app.request("/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceId: "not_a_source" }),
    });
    expect(invalidSourceRes.status).toBe(400);

    const badJsonRes = await app.request("/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad-json",
    });
    expect(badJsonRes.status).toBe(400);
  });

  it("returns merged CatalogResponse from GET /api/models", async () => {
    const userStateStore = createUserStateStore(createTempStateFile());
    const syncEngine = createSyncEngine({
      connectors: makeConnectors(),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore,
    });
    await syncEngine.syncAll();

    const app = createApp({
      userStateStore,
      syncEngine,
      searchHuggingFace: vi.fn().mockResolvedValue([]),
    });

    const res = await app.request("/api/models");
    expect(res.status).toBe(200);
    const body = CatalogResponseSchema.parse(await res.json());
    expect(body.models.length).toBeGreaterThanOrEqual(1);
    const gpt5 = body.models.find((m) => m.name === "GPT-5");
    expect(gpt5).toBeDefined();
    expect(gpt5?.metrics.gpqa_diamond?.value).toBe(84.2);
  });

  it("performs read-only GET /api/hf-search and imports selected record via POST /api/hf-import", async () => {
    const deepRecord = makeDeepHfRecord();
    const searchHuggingFace = vi
      .fn<(q: string) => Promise<RawModelRecord[]>>()
      .mockResolvedValue([deepRecord]);
    const userStateStore = createUserStateStore(createTempStateFile());
    const syncEngine = createSyncEngine({
      connectors: makeConnectors(),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore,
    });
    await syncEngine.syncAll();

    const app = createApp({ userStateStore, syncEngine, searchHuggingFace });

    const missingQ = await app.request("/api/hf-search");
    expect(missingQ.status).toBe(400);

    const emptyQ = await app.request("/api/hf-search?q=%20%20");
    expect(emptyQ.status).toBe(400);

    const searchRes = await app.request("/api/hf-search?q=qwen");
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as {
      results: Array<{
        hfRepoId: string;
        rawName: string;
        creator: string;
        averageScore: number | null;
        record: RawModelRecord;
      }>;
    };
    expect(searchHuggingFace).toHaveBeenCalledWith("qwen");
    expect(searchBody.results).toEqual([
      {
        hfRepoId: "Qwen/Qwen2.5-72B-Instruct",
        rawName: "Qwen2.5-72B-Instruct",
        creator: "Qwen",
        averageScore: 68.9,
        record: deepRecord,
      },
    ]);

    // Verify GET /api/hf-search did NOT mutate the session catalog
    const beforeImportCatalog = CatalogResponseSchema.parse(
      await (await app.request("/api/models")).json(),
    );
    expect(
      beforeImportCatalog.models.some(
        (m) => m.hfRepoId === "Qwen/Qwen2.5-72B-Instruct",
      ),
    ).toBe(false);

    // Invalid import payload -> 400
    const badImportRes = await app.request("/api/hf-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: { source: "huggingface" } }),
    });
    expect(badImportRes.status).toBe(400);

    // Non-huggingface source -> 400
    const nonHfSourceRes = await app.request("/api/hf-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        record: { ...deepRecord, source: "openrouter" },
      }),
    });
    expect(nonHfSourceRes.status).toBe(400);

    // Empty/whitespace hfRepoId -> 400
    const blankRepoIdRes = await app.request("/api/hf-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        record: { ...deepRecord, hfRepoId: "   " },
      }),
    });
    expect(blankRepoIdRes.status).toBe(400);

    // Omitted hfRepoId defaults from sourceModelId
    const { hfRepoId: _omitted, ...recordWithoutRepoId } = deepRecord;
    const defaultedRepoImportRes = await app.request("/api/hf-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: recordWithoutRepoId }),
    });
    expect(defaultedRepoImportRes.status).toBe(200);
    const defaultedBody = (await defaultedRepoImportRes.json()) as {
      imported: Array<{ hfRepoId?: string | null }>;
    };
    expect(defaultedBody.imported[0]?.hfRepoId).toBe(
      "Qwen/Qwen2.5-72B-Instruct",
    );

    // Valid import -> adds into session catalog
    const importRes = await app.request("/api/hf-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: deepRecord }),
    });
    expect(importRes.status).toBe(200);
    const importBody = (await importRes.json()) as {
      imported: Array<{ id: string; isPinnedHf?: boolean; hfRepoId?: string | null }>;
    };
    expect(importBody.imported).toHaveLength(1);
    expect(importBody.imported[0]?.isPinnedHf).toBe(true);
    expect(importBody.imported[0]?.hfRepoId).toBe("Qwen/Qwen2.5-72B-Instruct");

    const afterImportCatalog = CatalogResponseSchema.parse(
      await (await app.request("/api/models")).json(),
    );
    expect(
      afterImportCatalog.models.some(
        (m) => m.id === importBody.imported[0]?.id && m.isPinnedHf === true,
      ),
    ).toBe(true);
  });

  it("manages pools, pins referenced HF models, and preserves offline/unknown modelIds untouched", async () => {
    const deepRecord = makeDeepHfRecord();
    const userStateStore = createUserStateStore(createTempStateFile());
    const syncEngine = createSyncEngine({
      connectors: makeConnectors(),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore,
    });
    const app = createApp({
      userStateStore,
      syncEngine,
      searchHuggingFace: vi.fn().mockResolvedValue([]),
    });

    const importRes = await app.request("/api/hf-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: deepRecord }),
    });
    const { imported } = (await importRes.json()) as {
      imported: Array<{ id: string }>;
    };
    const hfModelId = imported[0]!.id;

    // Create pool containing both the HF-imported model and an unresolved/offline model ID
    const createPoolRes = await app.request("/api/pools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "My Eval Pool",
        modelIds: [hfModelId, "offline/missing-aa-model"],
        baselineModelId: hfModelId,
        isActive: true,
      }),
    });
    expect(createPoolRes.status).toBe(201);
    const { pool: createdPool } = (await createPoolRes.json()) as {
      pool: { id: string; name: string; modelIds: string[]; isActive: boolean };
    };
    expect(createdPool.modelIds).toEqual([hfModelId, "offline/missing-aa-model"]);

    const persistedAfterCreate = await userStateStore.read();
    expect(persistedAfterCreate.pinnedHfModels).toHaveLength(1);
    expect(persistedAfterCreate.pinnedHfModels[0]).toMatchObject({
      modelId: hfModelId,
      hfRepoId: "Qwen/Qwen2.5-72B-Instruct",
    });

    // GET /api/pools
    const listPoolsRes = await app.request("/api/pools");
    expect(listPoolsRes.status).toBe(200);
    const listPoolsBody = (await listPoolsRes.json()) as {
      pools: Array<{ id: string; modelIds: string[] }>;
    };
    expect(listPoolsBody.pools).toHaveLength(1);
    expect(listPoolsBody.pools[0]?.modelIds).toEqual([
      hfModelId,
      "offline/missing-aa-model",
    ]);

    // PATCH /api/pools/:id preserves offline ID and pins newly added HF model
    const secondDeepRecord = makeDeepHfRecord(
      "mistralai/Mixtral-8x22B-Instruct-v0.1",
      "Mixtral-8x22B-Instruct-v0.1",
    );
    const secondImportRes = await app.request("/api/hf-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: secondDeepRecord }),
    });
    const { imported: secondImported } = (await secondImportRes.json()) as {
      imported: Array<{ id: string }>;
    };
    const secondHfId = secondImported[0]!.id;

    const patchPoolRes = await app.request(`/api/pools/${createdPool.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Renamed Pool",
        modelIds: ["offline/missing-aa-model", secondHfId],
      }),
    });
    expect(patchPoolRes.status).toBe(200);
    const { pool: patchedPool } = (await patchPoolRes.json()) as {
      pool: { name: string; modelIds: string[] };
    };
    expect(patchedPool.name).toBe("Renamed Pool");
    expect(patchedPool.modelIds).toEqual(["offline/missing-aa-model", secondHfId]);

    const persistedAfterPatch = await userStateStore.read();
    expect(
      persistedAfterPatch.pinnedHfModels.some((p) => p.modelId === secondHfId),
    ).toBe(true);

    const missingPatchRes = await app.request("/api/pools/does-not-exist", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(missingPatchRes.status).toBe(404);

    // DELETE /api/pools/:id
    const deletePoolRes = await app.request(`/api/pools/${createdPool.id}`, {
      method: "DELETE",
    });
    expect(deletePoolRes.status).toBe(200);

    const deleteMissingRes = await app.request(`/api/pools/${createdPool.id}`, {
      method: "DELETE",
    });
    expect(deleteMissingRes.status).toBe(404);
  });

  it("creates and deletes custom models via /api/custom-models", async () => {
    const userStateStore = createUserStateStore(createTempStateFile());
    const syncEngine = createSyncEngine({
      connectors: makeConnectors(),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore,
    });
    const app = createApp({
      userStateStore,
      syncEngine,
      searchHuggingFace: vi.fn().mockResolvedValue([]),
    });

    const badRes = await app.request("/api/custom-models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "", creator: "Lab" }),
    });
    expect(badRes.status).toBe(400);

    const badIdRes = await app.request("/api/custom-models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "openai/gpt-5",
        name: "Bad ID",
        creator: "Lab",
      }),
    });
    expect(badIdRes.status).toBe(400);

    const whitespaceIdRes = await app.request("/api/custom-models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "   ",
        name: "Blank ID",
        creator: "Lab",
      }),
    });
    expect(whitespaceIdRes.status).toBe(400);

    const negativeSpecsRes = await app.request("/api/custom-models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Negative Specs",
        creator: "Lab",
        specs: { contextLength: -100, inputPricePer1M: -1 },
      }),
    });
    expect(negativeSpecsRes.status).toBe(400);

    const createRes = await app.request("/api/custom-models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Internal Eval 70B",
        creator: "Acme",
        isOpenWeights: true,
        specs: { contextLength: 131_072, inputPricePer1M: 0.9, outputPricePer1M: 1.8 },
      }),
    });
    expect(createRes.status).toBe(201);
    const { model } = (await createRes.json()) as {
      model: { id: string; name: string };
    };
    expect(model.id).toMatch(/^custom\//);

    const catalogRes = await app.request("/api/models");
    const catalog = CatalogResponseSchema.parse(await catalogRes.json());
    expect(catalog.models.some((m) => m.id === model.id && m.isCustom)).toBe(true);

    const deleteRes = await app.request(
      `/api/custom-models/${encodeURIComponent(model.id)}`,
      { method: "DELETE" },
    );
    expect(deleteRes.status).toBe(200);

    const deleteMissingRes = await app.request(
      `/api/custom-models/${encodeURIComponent(model.id)}`,
      { method: "DELETE" },
    );
    expect(deleteMissingRes.status).toBe(404);

    // Unencoded slash deletion: DELETE /api/custom-models/custom/<uuid>
    const createSecondRes = await app.request("/api/custom-models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "custom/unencoded-slash-1",
        name: "Unencoded Slash Model",
        creator: "Acme",
      }),
    });
    expect(createSecondRes.status).toBe(201);

    const unencodedDeleteRes = await app.request(
      "/api/custom-models/custom/unencoded-slash-1",
      { method: "DELETE" },
    );
    expect(unencodedDeleteRes.status).toBe(200);
  });

  it("upserts and deletes score overrides and pins deeper HF models on override", async () => {
    const deepRecord = makeDeepHfRecord();
    const userStateStore = createUserStateStore(createTempStateFile());
    const syncEngine = createSyncEngine({
      connectors: makeConnectors(),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore,
    });
    const app = createApp({
      userStateStore,
      syncEngine,
      searchHuggingFace: vi.fn().mockResolvedValue([]),
    });

    const importRes = await app.request("/api/hf-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: deepRecord }),
    });
    const { imported } = (await importRes.json()) as {
      imported: Array<{ id: string }>;
    };
    const hfModelId = imported[0]!.id;

    const putRes = await app.request("/api/score-overrides", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        modelId: hfModelId,
        metricKey: "swe_bench_verified",
        value: 52.5,
        note: "Local harness run",
      }),
    });
    expect(putRes.status).toBe(200);
    const { override } = (await putRes.json()) as {
      override: { modelId: string; metricKey: string; value: number };
    };
    expect(override.value).toBe(52.5);

    const persisted = await userStateStore.read();
    expect(persisted.pinnedHfModels).toHaveLength(1);
    expect(persisted.pinnedHfModels[0]?.hfRepoId).toBe(
      "Qwen/Qwen2.5-72B-Instruct",
    );

    const catalogRes = await app.request("/api/models");
    const catalog = CatalogResponseSchema.parse(await catalogRes.json());
    const overriddenModel = catalog.models.find((m) => m.id === hfModelId);
    expect(overriddenModel?.metrics.swe_bench_verified?.value).toBe(52.5);
    expect(overriddenModel?.metrics.swe_bench_verified?.isOverridden).toBe(true);

    const deleteRes = await app.request(
      `/api/score-overrides?modelId=${encodeURIComponent(hfModelId)}&metricKey=swe_bench_verified`,
      { method: "DELETE" },
    );
    expect(deleteRes.status).toBe(200);

    const deleteMissingRes = await app.request(
      `/api/score-overrides?modelId=${encodeURIComponent(hfModelId)}&metricKey=swe_bench_verified`,
      { method: "DELETE" },
    );
    expect(deleteMissingRes.status).toBe(404);
  });

  it("rejects Artificial Analysis keys and targeted sync in the public workbench", async () => {
    const userStateStore = createUserStateStore(createTempStateFile());
    const connectors = makeConnectors();
    const syncEngine = createSyncEngine({ connectors, userStateStore });
    const app = createApp({
      userStateStore,
      syncEngine,
      allowArtificialAnalysisKey: false,
    });

    const keyResult = await app.request("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ aaApiKey: "unexpected-key" }),
    });
    expect(keyResult.status).toBe(400);
    expect((await userStateStore.read()).settings.aaApiKey).toBeUndefined();

    const syncResult = await app.request("/api/sync", {
      method: "POST",
      body: JSON.stringify({ sourceId: "artificial_analysis" }),
    });
    expect(syncResult.status).toBe(400);
    expect(connectors.artificial_analysis).not.toHaveBeenCalled();

    const themeResult = await app.request("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ theme: "light" }),
    });
    expect(themeResult.status).toBe(200);
    expect(await themeResult.json()).toMatchObject({ theme: "light" });
  });

  it("redacts aaApiKey in GET/PUT /api/settings, preserves omitted key, and triggers AA sync only when key changes", async () => {
    const aaConnector = vi
      .fn<(apiKey: string) => Promise<RawModelRecord[]>>()
      .mockResolvedValue([
        {
          source: "artificial_analysis",
          sourceModelId: "aa-gpt-5",
          rawName: "GPT-5",
          creator: "OpenAI",
          scores: [
            {
              metricKey: "aa_intelligence_index",
              value: 78,
              unit: "index",
              sourceUrl: "https://artificialanalysis.ai",
            },
          ],
        },
      ]);
    const userStateStore = createUserStateStore(createTempStateFile());
    const syncEngine = createSyncEngine({
      connectors: makeConnectors({ artificial_analysis: aaConnector }),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore,
    });
    const app = createApp({
      userStateStore,
      syncEngine,
      searchHuggingFace: vi.fn().mockResolvedValue([]),
    });

    const initialRes = await app.request("/api/settings");
    expect(initialRes.status).toBe(200);
    const initialSettings = PublicSettingsSchema.parse(await initialRes.json());
    expect(initialSettings.hasAaApiKey).toBe(false);
    expect(initialSettings.aaApiKeyMasked).toBeNull();

    // Save AA API key -> masked in response, triggers AA sync atomically without redundant read()
    const readSpy = vi.spyOn(userStateStore, "read");
    const secretKey = "aa_secret_key_12345678";
    const putKeyRes = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aaApiKey: secretKey }),
    });
    expect(putKeyRes.status).toBe(200);
    // PUT /api/settings itself must not call userStateStore.read() outside the write queue
    // (1 call comes from syncSource("artificial_analysis") reading the updated key)
    expect(readSpy.mock.calls.length).toBeLessThanOrEqual(1);
    readSpy.mockRestore();
    const rawPutKeyText = await putKeyRes.text();
    expect(rawPutKeyText).not.toContain(secretKey);
    const putKeySettings = PublicSettingsSchema.parse(JSON.parse(rawPutKeyText));
    expect(putKeySettings.hasAaApiKey).toBe(true);
    expect(putKeySettings.aaApiKeyMasked).toBe("aa_s...5678");
    expect((putKeySettings as Record<string, unknown>).aaApiKey).toBeUndefined();

    await vi.waitFor(() => {
      expect(aaConnector).toHaveBeenCalledTimes(1);
    });
    expect(aaConnector).toHaveBeenCalledWith(secretKey);

    // Update theme only (aaApiKey omitted) -> preserves key, does NOT re-trigger AA sync
    const putThemeRes = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme: "light", defaultShowSparse: true }),
    });
    expect(putThemeRes.status).toBe(200);
    const putThemeSettings = PublicSettingsSchema.parse(await putThemeRes.json());
    expect(putThemeSettings.theme).toBe("light");
    expect(putThemeSettings.defaultShowSparse).toBe(true);
    expect(putThemeSettings.hasAaApiKey).toBe(true);
    expect(putThemeSettings.aaApiKeyMasked).toBe("aa_s...5678");
    expect(aaConnector).toHaveBeenCalledTimes(1);

    // Clear key with empty string -> clears key and triggers AA sync (which resets AA status)
    const clearKeyRes = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aaApiKey: "" }),
    });
    expect(clearKeyRes.status).toBe(200);
    const clearedSettings = PublicSettingsSchema.parse(await clearKeyRes.json());
    expect(clearedSettings.hasAaApiKey).toBe(false);
    expect(clearedSettings.aaApiKeyMasked).toBeNull();

    await vi.waitFor(() => {
      const aaStatus = syncEngine
        .getStatus()
        .find((s) => s.id === "artificial_analysis");
      expect(aaStatus?.state).toBe("pending");
      expect(aaStatus?.modelCount).toBe(0);
    });
    expect(aaConnector).toHaveBeenCalledTimes(1);
  });

  it("handles validation errors, upstream HF search failures, JSON body score-override deletes, and unknown /api/* 404s", async () => {
    const searchHuggingFace = vi
      .fn<(q: string) => Promise<RawModelRecord[]>>()
      .mockRejectedValueOnce(new Error("HF Datasets Server timeout"));
    const userStateStore = createUserStateStore(createTempStateFile());
    const syncEngine = createSyncEngine({
      connectors: makeConnectors(),
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore,
    });
    const app = createApp({ userStateStore, syncEngine, searchHuggingFace });

    const hfFailRes = await app.request("/api/hf-search?q=llama");
    expect(hfFailRes.status).toBe(502);

    const badPoolRes = await app.request("/api/pools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "   ", modelIds: [] }),
    });
    expect(badPoolRes.status).toBe(400);

    const badSettingsRes = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme: "neon" }),
    });
    expect(badSettingsRes.status).toBe(400);

    await app.request("/api/score-overrides", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        modelId: "openai/gpt-5::default",
        metricKey: "gpqa_diamond",
        value: 90,
      }),
    });

    const deleteByBodyRes = await app.request("/api/score-overrides", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        modelId: "openai/gpt-5::default",
        metricKey: "gpqa_diamond",
      }),
    });
    expect(deleteByBodyRes.status).toBe(200);

    const notFoundRes = await app.request("/api/nonexistent-endpoint");
    expect(notFoundRes.status).toBe(404);
    expect(await notFoundRes.json()).toEqual({ error: "Not found" });
  });
});
