import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UserStateSchema } from "@model-compare/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createUserStateStoreWithStorage } from "./userState.js";
import { createUserStateStore } from "./userStateStore.js";

describe("UserStateStore", () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it("serializes concurrent writes atomically and masks aaApiKey", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-state-"));
    dirs.push(dir);
    const store = createUserStateStore(join(dir, "user-state.json"));

    await Promise.all([
      store.createPool({
        name: "Coding",
        modelIds: ["m1", "m2"],
        baselineModelId: "m1",
        isActive: true,
      }),
      store.updateSettings({
        aaApiKey: "aa_secret_12345678",
        theme: "light",
      }),
      store.upsertScoreOverride({
        modelId: "hf/deep-model",
        metricKey: "gpqa_diamond",
        value: 64.2,
        note: "paper",
      }),
    ]);

    const state = await store.read();
    expect(state.pools).toHaveLength(1);
    expect(state.scoreOverrides).toHaveLength(1);
    const pub = await store.getPublicSettings();
    expect(pub.hasAaApiKey).toBe(true);
    expect(pub.aaApiKeyMasked).toBe("aa_s...5678");
    expect((pub as Record<string, unknown>).aaApiKey).toBeUndefined();
  });

  it("returns default empty state on ENOENT and masks short keys with ****", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-state-"));
    dirs.push(dir);
    const store = createUserStateStore(join(dir, "nested", "user-state.json"));

    const initial = await store.read();
    expect(initial).toEqual({
      pools: [],
      pinnedHfModels: [],
      customModels: [],
      scoreOverrides: [],
      settings: { theme: "dark", defaultShowSparse: false },
    });

    const pubEmpty = await store.getPublicSettings();
    expect(pubEmpty).toEqual({
      theme: "dark",
      defaultShowSparse: false,
      hasAaApiKey: false,
      aaApiKeyMasked: null,
    });

    const pubShort = await store.updateSettings({ aaApiKey: "short9" });
    expect(pubShort.hasAaApiKey).toBe(true);
    expect(pubShort.aaApiKeyMasked).toBe("****");

    const pubCleared = await store.updateSettings({ aaApiKey: "" });
    expect(pubCleared.hasAaApiKey).toBe(false);
    expect(pubCleared.aaApiKeyMasked).toBeNull();
  });

  it("supports pool CRUD, custom model CRUD, score override deletion, and HF pinning", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-state-"));
    dirs.push(dir);
    const store = createUserStateStore(join(dir, "user-state.json"));

    const p1 = await store.createPool({
      name: "Pool 1",
      modelIds: ["a", "b"],
      baselineModelId: "a",
      isActive: true,
    });
    const p2 = await store.createPool({
      name: "Pool 2",
      modelIds: ["c"],
      baselineModelId: null,
      isActive: true,
    });

    let state = await store.read();
    expect(state.pools.find((p) => p.id === p1.id)?.isActive).toBe(false);
    expect(state.pools.find((p) => p.id === p2.id)?.isActive).toBe(true);

    const updatedP1 = await store.updatePool(p1.id, {
      name: "Pool 1 Renamed",
      isActive: true,
    });
    expect(updatedP1.name).toBe("Pool 1 Renamed");
    state = await store.read();
    expect(state.pools.find((p) => p.id === p1.id)?.isActive).toBe(true);
    expect(state.pools.find((p) => p.id === p2.id)?.isActive).toBe(false);

    expect(await store.deletePool(p2.id)).toBe(true);
    expect(await store.deletePool("non-existent")).toBe(false);

    const cm = await store.upsertCustomModel({
      name: "My Custom",
      creator: "Local",
      isOpenWeights: true,
      specs: { contextLength: 32768 },
    });
    expect(cm.id).toBeTruthy();
    const cmUpdated = await store.upsertCustomModel({
      id: cm.id,
      name: "My Custom v2",
      creator: "Local",
      isOpenWeights: true,
      specs: { contextLength: 65536 },
    });
    expect(cmUpdated.createdAt).toBe(cm.createdAt);
    expect((await store.read()).customModels).toHaveLength(1);
    expect(await store.deleteCustomModel(cm.id)).toBe(true);
    expect((await store.read()).customModels).toHaveLength(0);

    await store.upsertScoreOverride({
      modelId: "m1",
      metricKey: "gpqa_diamond",
      value: 70,
    });
    await store.upsertScoreOverride({
      modelId: "m1",
      metricKey: "gpqa_diamond",
      value: 72.5,
      note: "updated",
    });
    expect((await store.read()).scoreOverrides).toHaveLength(1);
    expect((await store.read()).scoreOverrides[0]?.value).toBe(72.5);
    expect(await store.deleteScoreOverride("m1", "gpqa_diamond")).toBe(true);
    expect(await store.deleteScoreOverride("m1", "gpqa_diamond")).toBe(false);

    await store.pinHfModels([
      {
        modelId: "hf/org--model",
        hfRepoId: "org/model",
        lastReferencedAt: "2026-12-06T00:00:00.000Z",
      },
    ]);
    await store.pinHfModels([
      {
        modelId: "hf/org--model",
        hfRepoId: "org/model",
        lastReferencedAt: "2026-12-06T01:00:00.000Z",
      },
      {
        modelId: "hf/org--other",
        hfRepoId: "org/other",
        lastReferencedAt: "2026-12-06T01:00:00.000Z",
      },
    ]);
    const pinned = (await store.read()).pinnedHfModels;
    expect(pinned).toHaveLength(2);
    expect(pinned.find((p) => p.modelId === "hf/org--model")?.lastReferencedAt).toBe(
      "2026-12-06T01:00:00.000Z"
    );
  });

  it("keeps write queue healthy after a validation error and leaves no tmp files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-state-"));
    dirs.push(dir);
    const store = createUserStateStore(join(dir, "user-state.json"));

    await expect(
      store.createPool({ name: "", modelIds: ["m1"] })
    ).rejects.toThrow();
    await expect(store.updatePool("missing-id", { name: "x" })).rejects.toThrow(
      /Pool not found/
    );

    const pub = await store.updateSettings({ defaultShowSparse: true });
    expect(pub.defaultShowSparse).toBe(true);
    expect(readdirSync(dir)).toEqual(["user-state.json"]);
  });

  it("preserves aaApiKey when patch passes undefined and clears it on empty string", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-state-"));
    dirs.push(dir);
    const store = createUserStateStore(join(dir, "user-state.json"));

    await store.updateSettings({ aaApiKey: "aa_secret_12345678", theme: "light" });

    const preserved = await store.updateSettings({
      theme: "dark",
      aaApiKey: undefined,
    });
    expect(preserved.theme).toBe("dark");
    expect(preserved.hasAaApiKey).toBe(true);
    expect(preserved.aaApiKeyMasked).toBe("aa_s...5678");

    const cleared = await store.updateSettings({ aaApiKey: "" });
    expect(cleared.hasAaApiKey).toBe(false);
    expect(cleared.aaApiKeyMasked).toBeNull();
  });

  it("reports aaApiKeyChanged atomically via updateSettingsWithChange", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-state-"));
    dirs.push(dir);
    const store = createUserStateStore(join(dir, "user-state.json"));

    const setRes = await store.updateSettingsWithChange({
      aaApiKey: "  aa_secret_12345678  ",
    });
    expect(setRes.aaApiKeyChanged).toBe(true);
    expect(setRes.settings.hasAaApiKey).toBe(true);

    const sameRes = await store.updateSettingsWithChange({
      aaApiKey: "aa_secret_12345678",
      theme: "light",
    });
    expect(sameRes.aaApiKeyChanged).toBe(false);
    expect(sameRes.settings.theme).toBe("light");

    const omittedRes = await store.updateSettingsWithChange({
      defaultShowSparse: true,
    });
    expect(omittedRes.aaApiKeyChanged).toBe(false);
    expect(omittedRes.settings.hasAaApiKey).toBe(true);

    const clearedRes = await store.updateSettingsWithChange({ aaApiKey: "   " });
    expect(clearedRes.aaApiKeyChanged).toBe(true);
    expect(clearedRes.settings.hasAaApiKey).toBe(false);
  });
});

describe("storage-backed UserStateStore", () => {
  it("serializes mutations across stores using the storage lock", async () => {
    let state = UserStateSchema.parse({});
    let lock: Promise<unknown> = Promise.resolve();
    const storage = {
      async read() {
        return structuredClone(state);
      },
      async write(next: typeof state) {
        state = structuredClone(next);
      },
      withWriteLock<T>(callback: () => Promise<T>): Promise<T> {
        const result = lock.then(callback, callback);
        lock = result.catch(() => undefined);
        return result;
      },
    };
    const first = createUserStateStoreWithStorage(storage);
    const second = createUserStateStoreWithStorage(storage);

    await Promise.all([
      first.createPool({ name: "First", modelIds: ["a"] }),
      second.createPool({ name: "Second", modelIds: ["b"] }),
    ]);
    expect((await first.read()).pools.map((pool) => pool.name)).toEqual([
      "First",
      "Second",
    ]);

    await expect(first.createPool({ name: "", modelIds: [] })).rejects.toThrow();
    await second.updateSettings({ theme: "light" });
    expect((await first.read()).settings.theme).toBe("light");
  });
});
