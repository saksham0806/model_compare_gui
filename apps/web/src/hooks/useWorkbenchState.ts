import type {
  CanonicalModel,
  CustomModel,
  MetricDefinition,
  PoolPreset,
  PublicSettings,
  ScoreOverride,
  SyncSourceId,
  SyncSourceStatus,
  ThemeMode,
} from "@model-compare/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { pickDefaultFlagshipPool } from "../components/CatalogSidebar.js";
import {
  api,
  type HfSearchResult,
  type UpdateSettingsInput,
  type UpsertCustomModelInput,
  type UpsertScoreOverrideInput,
} from "../lib/api.js";

const DEFAULT_POLL_INTERVAL_MS = 750;

const DEFAULT_SETTINGS: PublicSettings = {
  theme: "dark",
  defaultShowSparse: false,
  hasAaApiKey: false,
  aaApiKeyMasked: null,
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function applyThemeClass(theme: ThemeMode): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("light", theme === "light");
  root.classList.toggle("dark", theme === "dark");
}

function buildSourceSyncSignature(
  sources: readonly SyncSourceStatus[],
): string {
  return sources
    .map(
      (s) =>
        `${s.id}:${s.state}:${s.lastSyncedAt ?? ""}:${s.modelCount}:${s.benchmarkCount}`,
    )
    .join("|");
}

/**
 * Determine whether the frontend should continue polling `/api/sync/status`.
 * Unconfigured Artificial Analysis remains `pending` by design and should not
 * keep polling indefinitely when `hasAaApiKey` is false.
 */
export function shouldContinuePolling(
  syncSources: readonly SyncSourceStatus[],
  hasAaApiKey: boolean,
): boolean {
  if (syncSources.length === 0) {
    return true;
  }
  return syncSources.some(
    (source) =>
      source.state === "syncing" ||
      (source.state === "pending" &&
        (source.id !== "artificial_analysis" || hasAaApiKey)),
  );
}

export interface UseWorkbenchStateOptions {
  pollIntervalMs?: number;
}

export interface WorkbenchState {
  models: CanonicalModel[];
  metrics: MetricDefinition[];
  syncSources: SyncSourceStatus[];
  pools: PoolPreset[];
  activePoolId: string | null;
  poolIds: string[];
  baselineModelId: string | null;
  settings: PublicSettings;
  showSparse: boolean;
  setShowSparse: (show: boolean) => void;
  isLoading: boolean;
  isSyncing: boolean;
  error: string | null;
  togglePoolModel: (modelId: string) => Promise<void>;
  removePoolModel: (modelId: string) => Promise<void>;
  pinBaseline: (modelId: string | null) => Promise<void>;
  selectPreset: (poolId: string) => Promise<void>;
  savePreset: (name?: string) => Promise<PoolPreset | null>;
  deletePreset: (poolId: string) => Promise<void>;
  clearPool: () => Promise<void>;
  refreshSync: (sourceId?: SyncSourceId) => Promise<void>;
  searchHf: (query: string) => Promise<HfSearchResult[]>;
  importHf: (
    target: HfSearchResult | unknown,
    addToPool?: boolean,
  ) => Promise<CanonicalModel[]>;
  upsertCustomModel: (
    input: UpsertCustomModelInput,
    addToPool?: boolean,
  ) => Promise<CustomModel>;
  deleteCustomModel: (id: string) => Promise<void>;
  upsertScoreOverride: (
    input: UpsertScoreOverrideInput,
  ) => Promise<ScoreOverride>;
  deleteScoreOverride: (modelId: string, metricKey: string) => Promise<void>;
  updateSettings: (input: UpdateSettingsInput) => Promise<PublicSettings>;
  toggleTheme: () => Promise<void>;
}

/**
 * Central state hook managing sync polling, incremental catalog refreshes,
 * first-launch 4-flagship seeding, pool presets, custom models, overrides, and settings.
 */
export function useWorkbenchState(
  options: UseWorkbenchStateOptions = {},
): WorkbenchState {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  const [models, setModels] = useState<CanonicalModel[]>([]);
  const [metrics, setMetrics] = useState<MetricDefinition[]>([]);
  const [syncSources, setSyncSources] = useState<SyncSourceStatus[]>([]);
  const [pools, setPools] = useState<PoolPreset[]>([]);
  const [activePoolId, setActivePoolId] = useState<string | null>(null);
  const [poolIds, setPoolIds] = useState<string[]>([]);
  const [baselineModelId, setBaselineModelId] = useState<string | null>(null);
  const [settings, setSettings] = useState<PublicSettings>(DEFAULT_SETTINGS);
  const [showSparse, setShowSparse] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [poolsLoaded, setPoolsLoaded] = useState(false);
  const [pollTick, setPollTick] = useState(0);

  const mountedRef = useRef(true);
  const lastCatalogSignatureRef = useRef("");
  const hasAttemptedAutoSeedRef = useRef(false);
  const hasUserEditedPoolRef = useRef(false);
  const inFlightCreatePoolRef = useRef<Promise<PoolPreset | null> | null>(null);
  const poolPersistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const settingsRef = useRef<PublicSettings>(DEFAULT_SETTINGS);
  const poolStateRef = useRef<{
    activePoolId: string | null;
    poolIds: string[];
    baselineModelId: string | null;
  }>({
    activePoolId: null,
    poolIds: [],
    baselineModelId: null,
  });

  useEffect(() => {
    settingsRef.current = settings;
    applyThemeClass(settings.theme);
  }, [settings]);

  useEffect(() => {
    poolStateRef.current = { activePoolId, poolIds, baselineModelId };
  }, [activePoolId, poolIds, baselineModelId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshCatalog = useCallback(async () => {
    const catalog = await api.getCatalog();
    if (!mountedRef.current) return catalog;
    setModels(catalog.models);
    setMetrics(catalog.metrics);
    setSyncSources(catalog.syncSources);
    lastCatalogSignatureRef.current = buildSourceSyncSignature(
      catalog.syncSources,
    );
    return catalog;
  }, []);

  // Initial load
  useEffect(() => {
    let cancelled = false;

    async function loadInitial() {
      setIsLoading(true);
      const [statusRes, settingsRes, poolsRes, catalogRes] =
        await Promise.allSettled([
          api.getSyncStatus(),
          api.getSettings(),
          api.getPools(),
          api.getCatalog(),
        ]);

      if (cancelled || !mountedRef.current) return;

      if (settingsRes.status === "fulfilled") {
        setSettings(settingsRes.value);
        setShowSparse(settingsRes.value.defaultShowSparse);
        applyThemeClass(settingsRes.value.theme);
      }

      if (poolsRes.status === "fulfilled") {
        const fetchedPools = poolsRes.value;
        setPools(fetchedPools);
        const activePool = fetchedPools.find((pool) => pool.isActive);
        if (activePool) {
          poolStateRef.current = {
            activePoolId: activePool.id,
            poolIds: activePool.modelIds,
            baselineModelId: activePool.baselineModelId,
          };
          setActivePoolId(activePool.id);
          setPoolIds(activePool.modelIds);
          setBaselineModelId(activePool.baselineModelId);
        }
        setPoolsLoaded(true);
      }

      if (catalogRes.status === "fulfilled") {
        setModels(catalogRes.value.models);
        setMetrics(catalogRes.value.metrics);
        lastCatalogSignatureRef.current = buildSourceSyncSignature(
          catalogRes.value.syncSources,
        );
        setSyncSources(
          statusRes.status === "fulfilled"
            ? statusRes.value
            : catalogRes.value.syncSources,
        );
      } else if (statusRes.status === "fulfilled") {
        setSyncSources(statusRes.value);
      }

      const firstFailure = [statusRes, settingsRes, poolsRes, catalogRes].find(
        (res) => res.status === "rejected",
      );
      if (firstFailure && firstFailure.status === "rejected") {
        const reason = firstFailure.reason;
        setError(
          reason instanceof Error ? reason.message : "Failed to load workbench",
        );
      } else {
        setError(null);
      }

      setIsLoading(false);
      setInitialLoaded(true);
    }

    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, []);

  const isSyncing = shouldContinuePolling(syncSources, settings.hasAaApiKey);

  // Sync polling while sources are syncing or active sources are pending
  useEffect(() => {
    if (!initialLoaded || !isSyncing) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const nextStatuses = await api.getSyncStatus();
        if (cancelled || !mountedRef.current) return;
        setSyncSources(nextStatuses);
        setError(null);

        const nextSig = buildSourceSyncSignature(nextStatuses);
        if (nextSig !== lastCatalogSignatureRef.current) {
          await refreshCatalog();
        }
      } catch (err) {
        if (!cancelled && mountedRef.current) {
          setError(
            err instanceof Error ? err.message : "Sync status check failed",
          );
        }
      } finally {
        if (!cancelled && mountedRef.current) {
          setPollTick((tick) => tick + 1);
        }
      }
    }, pollIntervalMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [initialLoaded, isSyncing, pollIntervalMs, pollTick, refreshCatalog]);

  // First-launch 4-flagship auto-seeding rule
  useEffect(() => {
    if (
      !initialLoaded ||
      !poolsLoaded ||
      hasAttemptedAutoSeedRef.current ||
      hasUserEditedPoolRef.current ||
      pools.length > 0 ||
      poolIds.length > 0 ||
      isSyncing ||
      models.length === 0
    ) {
      return;
    }

    const seededIds = pickDefaultFlagshipPool(models, metrics);
    hasAttemptedAutoSeedRef.current = true;
    if (seededIds.length === 0) {
      return;
    }

    poolStateRef.current = {
      ...poolStateRef.current,
      poolIds: seededIds,
    };
    setPoolIds(seededIds);
    const seedPromise = api
      .createPool({
        name: "Flagship Mix",
        modelIds: seededIds,
        baselineModelId: null,
        isActive: true,
      })
      .then((created) => {
        if (!mountedRef.current) return null;
        poolStateRef.current = {
          ...poolStateRef.current,
          activePoolId: created.id,
        };
        setPools([created]);
        setActivePoolId(created.id);
        if (!hasUserEditedPoolRef.current) {
          poolStateRef.current = {
            activePoolId: created.id,
            poolIds: created.modelIds,
            baselineModelId: created.baselineModelId,
          };
          setPoolIds(created.modelIds);
          setBaselineModelId(created.baselineModelId);
        }
        return created;
      })
      .catch(() => null)
      .finally(() => {
        if (inFlightCreatePoolRef.current === seedPromise) {
          inFlightCreatePoolRef.current = null;
        }
      });

    inFlightCreatePoolRef.current = seedPromise;
  }, [
    initialLoaded,
    poolsLoaded,
    pools.length,
    poolIds.length,
    isSyncing,
    models,
    metrics,
  ]);

  const enqueuePoolOp = useCallback(<T,>(op: () => Promise<T>): Promise<T> => {
    const run = poolPersistQueueRef.current.then(async () => {
      if (inFlightCreatePoolRef.current) {
        await inFlightCreatePoolRef.current;
      }
      return op();
    });
    poolPersistQueueRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }, []);

  const persistPoolPatch = useCallback((): Promise<void> => {
    return enqueuePoolOp(async () => {
      const {
        activePoolId: currentActiveId,
        poolIds: latestIds,
        baselineModelId: latestBaseline,
      } = poolStateRef.current;

      if (currentActiveId) {
        const updated = await api.updatePool(currentActiveId, {
          modelIds: latestIds,
          baselineModelId: latestBaseline,
        });
        if (!mountedRef.current) return;
        setPools((prev) =>
          prev.map((pool) => (pool.id === updated.id ? updated : pool)),
        );
        return;
      }

      const createPromise = api
        .createPool({
          name: "Active Pool",
          modelIds: latestIds,
          baselineModelId: latestBaseline,
          isActive: true,
        })
        .then((created) => {
          if (!mountedRef.current) return null;
          poolStateRef.current = {
            ...poolStateRef.current,
            activePoolId: created.id,
          };
          setActivePoolId(created.id);
          setPools((prev) => [
            ...prev.map((pool) => ({ ...pool, isActive: false })),
            created,
          ]);
          return created;
        })
        .finally(() => {
          if (inFlightCreatePoolRef.current === createPromise) {
            inFlightCreatePoolRef.current = null;
          }
        });

      inFlightCreatePoolRef.current = createPromise;
      const created = await createPromise;
      if (!created || !mountedRef.current) return;

      const after = poolStateRef.current;
      if (
        after.poolIds !== latestIds ||
        after.baselineModelId !== latestBaseline
      ) {
        const updated = await api.updatePool(created.id, {
          modelIds: after.poolIds,
          baselineModelId: after.baselineModelId,
        });
        if (!mountedRef.current) return;
        setPools((prev) =>
          prev.map((pool) => (pool.id === updated.id ? updated : pool)),
        );
      }
    });
  }, [enqueuePoolOp]);

  const togglePoolModel = useCallback(
    async (modelId: string) => {
      hasUserEditedPoolRef.current = true;
      const { poolIds: currentIds, baselineModelId: currentBaseline } =
        poolStateRef.current;
      const exists = currentIds.includes(modelId);
      const nextIds = exists
        ? currentIds.filter((id) => id !== modelId)
        : [...currentIds, modelId];
      const nextBaseline =
        exists && currentBaseline === modelId ? null : currentBaseline;

      poolStateRef.current = {
        ...poolStateRef.current,
        poolIds: nextIds,
        baselineModelId: nextBaseline,
      };
      setPoolIds(nextIds);
      setBaselineModelId(nextBaseline);
      await persistPoolPatch();
    },
    [persistPoolPatch],
  );

  const removePoolModel = useCallback(
    async (modelId: string) => {
      hasUserEditedPoolRef.current = true;
      const { poolIds: currentIds, baselineModelId: currentBaseline } =
        poolStateRef.current;
      const nextIds = currentIds.filter((id) => id !== modelId);
      const nextBaseline = currentBaseline === modelId ? null : currentBaseline;
      poolStateRef.current = {
        ...poolStateRef.current,
        poolIds: nextIds,
        baselineModelId: nextBaseline,
      };
      setPoolIds(nextIds);
      setBaselineModelId(nextBaseline);
      await persistPoolPatch();
    },
    [persistPoolPatch],
  );

  const pinBaseline = useCallback(
    async (modelId: string | null) => {
      hasUserEditedPoolRef.current = true;
      const { baselineModelId: currentBaseline } = poolStateRef.current;
      const nextBaseline = currentBaseline === modelId ? null : modelId;
      poolStateRef.current = {
        ...poolStateRef.current,
        baselineModelId: nextBaseline,
      };
      setBaselineModelId(nextBaseline);
      await persistPoolPatch();
    },
    [persistPoolPatch],
  );

  const selectPreset = useCallback(
    (poolId: string) => {
      hasUserEditedPoolRef.current = true;
      return enqueuePoolOp(async () => {
        const activated = await api.updatePool(poolId, { isActive: true });
        if (!mountedRef.current) return;
        poolStateRef.current = {
          activePoolId: activated.id,
          poolIds: activated.modelIds,
          baselineModelId: activated.baselineModelId,
        };
        setPools((prev) =>
          prev.map((pool) =>
            pool.id === activated.id
              ? activated
              : { ...pool, isActive: false },
          ),
        );
        setActivePoolId(activated.id);
        setPoolIds(activated.modelIds);
        setBaselineModelId(activated.baselineModelId);
      });
    },
    [enqueuePoolOp],
  );

  const savePreset = useCallback(
    (name?: string) => {
      hasUserEditedPoolRef.current = true;
      return enqueuePoolOp(async () => {
        const {
          activePoolId: currentActiveId,
          poolIds: currentIds,
          baselineModelId: currentBaseline,
        } = poolStateRef.current;

        const trimmedName = name?.trim();
        if (currentActiveId && !trimmedName) {
          const updated = await api.updatePool(currentActiveId, {
            modelIds: currentIds,
            baselineModelId: currentBaseline,
            isActive: true,
          });
          if (!mountedRef.current) return updated;
          setPools((prev) =>
            prev.map((pool) =>
              pool.id === updated.id ? updated : { ...pool, isActive: false },
            ),
          );
          return updated;
        }

        const poolName = trimmedName || "Saved Pool";
        const created = await api.createPool({
          name: poolName,
          modelIds: currentIds,
          baselineModelId: currentBaseline,
          isActive: true,
        });
        if (!mountedRef.current) return created;
        poolStateRef.current = {
          ...poolStateRef.current,
          activePoolId: created.id,
        };
        setPools((prev) => [
          ...prev.map((pool) => ({ ...pool, isActive: false })),
          created,
        ]);
        setActivePoolId(created.id);
        return created;
      });
    },
    [enqueuePoolOp],
  );

  const deletePreset = useCallback(
    (poolId: string) => {
      hasUserEditedPoolRef.current = true;
      hasAttemptedAutoSeedRef.current = true;
      return enqueuePoolOp(async () => {
        await api.deletePool(poolId);
        if (!mountedRef.current) return;
        setPools((prev) => prev.filter((pool) => pool.id !== poolId));
        if (poolStateRef.current.activePoolId === poolId) {
          poolStateRef.current = {
            activePoolId: null,
            poolIds: [],
            baselineModelId: null,
          };
          setActivePoolId(null);
          setPoolIds([]);
          setBaselineModelId(null);
        }
      });
    },
    [enqueuePoolOp],
  );

  const clearPool = useCallback(async () => {
    hasUserEditedPoolRef.current = true;
    poolStateRef.current = {
      ...poolStateRef.current,
      poolIds: [],
      baselineModelId: null,
    };
    setPoolIds([]);
    setBaselineModelId(null);
    await enqueuePoolOp(async () => {
      const {
        activePoolId: currentActiveId,
        poolIds: latestIds,
        baselineModelId: latestBaseline,
      } = poolStateRef.current;
      if (!currentActiveId) return;
      const updated = await api.updatePool(currentActiveId, {
        modelIds: latestIds,
        baselineModelId: latestBaseline,
      });
      if (!mountedRef.current) return;
      setPools((prev) =>
        prev.map((pool) => (pool.id === updated.id ? updated : pool)),
      );
    });
  }, [enqueuePoolOp]);

  const refreshSync = useCallback(
    async (sourceId?: SyncSourceId) => {
      setSyncSources((prev) =>
        prev.map((source) =>
          !sourceId || source.id === sourceId
            ? { ...source, state: "syncing", error: null }
            : source,
        ),
      );
      const updatedStatuses = await api.triggerSync(sourceId);
      if (!mountedRef.current) return;
      setSyncSources(updatedStatuses);
      await refreshCatalog();
    },
    [refreshCatalog],
  );

  const searchHf = useCallback((query: string) => {
    return api.searchHf(query);
  }, []);

  const importHf = useCallback(
    async (target: HfSearchResult | unknown, addToPool = true) => {
      const record =
        typeof target === "object" &&
        target !== null &&
        "record" in target
          ? (target as HfSearchResult).record
          : target;
      const imported = await api.importHfRecord(record);
      await refreshCatalog();
      if (addToPool && imported.length > 0 && mountedRef.current) {
        const primaryId = imported[0]!.id;
        if (!poolStateRef.current.poolIds.includes(primaryId)) {
          await togglePoolModel(primaryId);
        }
      }
      return imported;
    },
    [refreshCatalog, togglePoolModel],
  );

  const upsertCustomModel = useCallback(
    async (input: UpsertCustomModelInput, addToPool = true) => {
      const created = await api.upsertCustomModel(input);
      await refreshCatalog();
      if (
        addToPool &&
        mountedRef.current &&
        !poolStateRef.current.poolIds.includes(created.id)
      ) {
        await togglePoolModel(created.id);
      }
      return created;
    },
    [refreshCatalog, togglePoolModel],
  );

  const deleteCustomModel = useCallback(
    async (id: string) => {
      await api.deleteCustomModel(id);
      if (poolStateRef.current.poolIds.includes(id)) {
        await removePoolModel(id);
      }
      await refreshCatalog();
    },
    [refreshCatalog, removePoolModel],
  );

  const upsertScoreOverride = useCallback(
    async (input: UpsertScoreOverrideInput) => {
      const override = await api.upsertScoreOverride(input);
      await refreshCatalog();
      return override;
    },
    [refreshCatalog],
  );

  const deleteScoreOverride = useCallback(
    async (modelId: string, metricKey: string) => {
      await api.deleteScoreOverride(modelId, metricKey);
      await refreshCatalog();
    },
    [refreshCatalog],
  );

  const updateSettings = useCallback(
    async (input: UpdateSettingsInput) => {
      const nextSettings = await api.updateSettings(input);
      if (!mountedRef.current) return nextSettings;
      setSettings(nextSettings);
      if (input.defaultShowSparse !== undefined) {
        setShowSparse(nextSettings.defaultShowSparse);
      }
      if (input.aaApiKey !== undefined) {
        let nextStatuses = await api.getSyncStatus();
        if (!mountedRef.current) return nextSettings;

        if (!nextSettings.hasAaApiKey) {
          const waitStepMs = Math.min(pollIntervalMs, 100);
          const maxAttempts = 20;
          for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
            const aa = nextStatuses.find(
              (source) => source.id === "artificial_analysis",
            );
            if (!aa || aa.state === "pending") {
              break;
            }
            await delay(waitStepMs);
            if (!mountedRef.current) return nextSettings;
            nextStatuses = await api.getSyncStatus();
          }
          if (mountedRef.current) {
            setSyncSources(nextStatuses);
            await refreshCatalog();
          }
        } else {
          setSyncSources(nextStatuses);
        }
      }
      return nextSettings;
    },
    [pollIntervalMs, refreshCatalog],
  );

  const toggleTheme = useCallback(async () => {
    const nextTheme: ThemeMode =
      settingsRef.current.theme === "dark" ? "light" : "dark";
    setSettings((prev) => ({ ...prev, theme: nextTheme }));
    await updateSettings({ theme: nextTheme });
  }, [updateSettings]);

  return {
    models,
    metrics,
    syncSources,
    pools,
    activePoolId,
    poolIds,
    baselineModelId,
    settings,
    showSparse,
    setShowSparse,
    isLoading,
    isSyncing,
    error,
    togglePoolModel,
    removePoolModel,
    pinBaseline,
    selectPreset,
    savePreset,
    deletePreset,
    clearPool,
    refreshSync,
    searchHf,
    importHf,
    upsertCustomModel,
    deleteCustomModel,
    upsertScoreOverride,
    deleteScoreOverride,
    updateSettings,
    toggleTheme,
  };
}
