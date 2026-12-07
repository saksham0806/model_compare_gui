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

    setPoolIds(seededIds);
    void api
      .createPool({
        name: "Flagship Mix",
        modelIds: seededIds,
        baselineModelId: null,
        isActive: true,
      })
      .then((created) => {
        if (!mountedRef.current) return;
        setPools([created]);
        setActivePoolId(created.id);
        if (!hasUserEditedPoolRef.current) {
          setPoolIds(created.modelIds);
          setBaselineModelId(created.baselineModelId);
        }
      })
      .catch(() => {
        // Keep seeded local pool even if persistence fails transiently
      });
  }, [
    initialLoaded,
    poolsLoaded,
    pools.length,
    poolIds.length,
    isSyncing,
    models,
    metrics,
  ]);

  const persistPoolPatch = useCallback(
    async (
      nextModelIds: string[],
      nextBaseline: string | null,
    ): Promise<void> => {
      const currentActiveId = poolStateRef.current.activePoolId;
      if (!currentActiveId) return;
      const updated = await api.updatePool(currentActiveId, {
        modelIds: nextModelIds,
        baselineModelId: nextBaseline,
      });
      if (!mountedRef.current) return;
      setPools((prev) =>
        prev.map((pool) => (pool.id === updated.id ? updated : pool)),
      );
    },
    [],
  );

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

      setPoolIds(nextIds);
      setBaselineModelId(nextBaseline);
      await persistPoolPatch(nextIds, nextBaseline);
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
      setPoolIds(nextIds);
      setBaselineModelId(nextBaseline);
      await persistPoolPatch(nextIds, nextBaseline);
    },
    [persistPoolPatch],
  );

  const pinBaseline = useCallback(
    async (modelId: string | null) => {
      hasUserEditedPoolRef.current = true;
      const { poolIds: currentIds, baselineModelId: currentBaseline } =
        poolStateRef.current;
      const nextBaseline = currentBaseline === modelId ? null : modelId;
      setBaselineModelId(nextBaseline);
      await persistPoolPatch(currentIds, nextBaseline);
    },
    [persistPoolPatch],
  );

  const selectPreset = useCallback(async (poolId: string) => {
    hasUserEditedPoolRef.current = true;
    const activated = await api.updatePool(poolId, { isActive: true });
    if (!mountedRef.current) return;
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
  }, []);

  const savePreset = useCallback(async (name?: string) => {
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
    setPools((prev) => [
      ...prev.map((pool) => ({ ...pool, isActive: false })),
      created,
    ]);
    setActivePoolId(created.id);
    return created;
  }, []);

  const deletePreset = useCallback(async (poolId: string) => {
    await api.deletePool(poolId);
    if (!mountedRef.current) return;
    setPools((prev) => prev.filter((pool) => pool.id !== poolId));
    if (poolStateRef.current.activePoolId === poolId) {
      setActivePoolId(null);
    }
  }, []);

  const clearPool = useCallback(async () => {
    hasUserEditedPoolRef.current = true;
    setPoolIds([]);
    setBaselineModelId(null);
    await persistPoolPatch([], null);
  }, [persistPoolPatch]);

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

  const updateSettings = useCallback(async (input: UpdateSettingsInput) => {
    const nextSettings = await api.updateSettings(input);
    if (!mountedRef.current) return nextSettings;
    setSettings(nextSettings);
    if (input.defaultShowSparse !== undefined) {
      setShowSparse(nextSettings.defaultShowSparse);
    }
    if (input.aaApiKey !== undefined) {
      const nextStatuses = await api.getSyncStatus();
      if (mountedRef.current) {
        setSyncSources(nextStatuses);
      }
    }
    return nextSettings;
  }, []);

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
