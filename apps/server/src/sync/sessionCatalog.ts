import {
  type CanonicalModel,
  type CatalogResponse,
  type SyncSourceId,
  type SyncSourceStatus,
  type UserState,
} from "@model-compare/shared";
import type { RawModelRecord } from "../connectors/types.js";
import { resolveCatalog } from "../domain/entityResolver.js";
import { normalizeCatalogMetrics } from "../domain/normalization.js";

export type UpstreamSyncSourceId = Exclude<SyncSourceId, "user_custom">;

export interface UpstreamSourceMeta {
  id: UpstreamSyncSourceId;
  label: string;
  attributionUrl: string;
}

export const UPSTREAM_SOURCES: readonly UpstreamSourceMeta[] = [
  {
    id: "openrouter",
    label: "OpenRouter",
    attributionUrl: "https://openrouter.ai",
  },
  {
    id: "models_dev",
    label: "Models.dev",
    attributionUrl: "https://models.dev",
  },
  {
    id: "epoch_ai",
    label: "Epoch AI",
    attributionUrl: "https://epoch.ai/benchmarks",
  },
  {
    id: "livebench",
    label: "LiveBench",
    attributionUrl: "https://livebench.ai",
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    attributionUrl:
      "https://huggingface.co/spaces/open-llm-leaderboard/open_llm_leaderboard",
  },
  {
    id: "artificial_analysis",
    label: "Artificial Analysis",
    attributionUrl: "https://artificialanalysis.ai",
  },
] as const;

const UPSTREAM_SOURCE_META_MAP = new Map<UpstreamSyncSourceId, UpstreamSourceMeta>(
  UPSTREAM_SOURCES.map((meta) => [meta.id, meta]),
);

export function isUpstreamSyncSourceId(
  sourceId: SyncSourceId,
): sourceId is UpstreamSyncSourceId {
  return UPSTREAM_SOURCE_META_MAP.has(sourceId as UpstreamSyncSourceId);
}

function createInitialStatus(meta: UpstreamSourceMeta): SyncSourceStatus {
  return {
    id: meta.id,
    label: meta.label,
    state: "pending",
    modelCount: 0,
    benchmarkCount: 0,
    lastSyncedAt: null,
    error: null,
    attributionUrl: meta.attributionUrl,
  };
}

function countDistinctBenchmarks(records: readonly RawModelRecord[]): number {
  const keys = new Set<string>();
  for (const record of records) {
    for (const score of record.scores) {
      keys.add(score.metricKey);
    }
  }
  return keys.size;
}

function recordImportKey(record: RawModelRecord): string {
  const repoOrId = (record.hfRepoId ?? record.sourceModelId).trim().toLowerCase();
  return `${record.source}::${repoOrId}`;
}

function combinedRecordKey(record: RawModelRecord): string {
  return `${record.source}::${record.sourceModelId.trim().toLowerCase()}`;
}

function createRecordMatcher(
  targetRecords: readonly RawModelRecord[],
): (model: CanonicalModel) => boolean {
  if (targetRecords.length === 0) {
    return () => false;
  }

  const repoIds = new Set<string>();
  const sourceUrls = new Set<string>();
  for (const record of targetRecords) {
    const repoKey = (record.hfRepoId ?? record.sourceModelId).trim().toLowerCase();
    if (repoKey) {
      repoIds.add(repoKey);
    }
    for (const score of record.scores) {
      if (score.sourceUrl) {
        sourceUrls.add(score.sourceUrl);
      }
    }
  }

  const isolatedModels = resolveCatalog([...targetRecords], [], []).models;
  const isolatedIds = new Set(isolatedModels.map((model) => model.id));

  return (model: CanonicalModel): boolean => {
    if (model.isCustom) {
      return false;
    }
    if (isolatedIds.has(model.id)) {
      return true;
    }
    if (sourceUrls.size > 0) {
      for (const cell of Object.values(model.metrics)) {
        for (const obs of cell.observations) {
          if (obs.sourceUrl && sourceUrls.has(obs.sourceUrl)) {
            return true;
          }
        }
      }
    }
    if (
      model.variant === null &&
      model.hfRepoId &&
      repoIds.has(model.hfRepoId.trim().toLowerCase())
    ) {
      return true;
    }
    return false;
  };
}

export interface SessionCatalog {
  readonly rawBySource: Map<SyncSourceId, RawModelRecord[]>;
  readonly importedHfRecords: RawModelRecord[];
  readonly sourceStatuses: Map<SyncSourceId, SyncSourceStatus>;
  getStatuses(): SyncSourceStatus[];
  setSourceSyncing(sourceId: UpstreamSyncSourceId): void;
  setSourceReady(
    sourceId: UpstreamSyncSourceId,
    records: RawModelRecord[],
    syncedAt?: string,
  ): void;
  setSourceError(sourceId: UpstreamSyncSourceId, errorMessage: string): void;
  clearSource(sourceId: UpstreamSyncSourceId): void;
  upsertImportedHfRecords(records: RawModelRecord[]): void;
  buildMergedCatalog(userState: UserState): CatalogResponse;
  findModelsForRecords(
    models: readonly CanonicalModel[],
    targetRecords: readonly RawModelRecord[],
  ): CanonicalModel[];
}

/**
 * Create an in-memory session catalog holding live upstream records,
 * on-demand imported Hugging Face records, and per-source sync statuses.
 */
export function createSessionCatalog(): SessionCatalog {
  const rawBySource = new Map<SyncSourceId, RawModelRecord[]>();
  const importedHfRecords: RawModelRecord[] = [];
  const importedIndexByKey = new Map<string, number>();
  const sourceStatuses = new Map<SyncSourceId, SyncSourceStatus>();

  for (const meta of UPSTREAM_SOURCES) {
    rawBySource.set(meta.id, []);
    sourceStatuses.set(meta.id, createInitialStatus(meta));
  }

  function updateStatus(
    sourceId: UpstreamSyncSourceId,
    patch: Partial<SyncSourceStatus>,
  ): void {
    const meta = UPSTREAM_SOURCE_META_MAP.get(sourceId)!;
    const current = sourceStatuses.get(sourceId) ?? createInitialStatus(meta);
    sourceStatuses.set(sourceId, {
      ...current,
      ...patch,
      id: meta.id,
      label: meta.label,
      attributionUrl: meta.attributionUrl,
    });
  }

  function collectDeduplicatedRawRecords(): RawModelRecord[] {
    const byKey = new Map<string, RawModelRecord>();
    for (const meta of UPSTREAM_SOURCES) {
      const records = rawBySource.get(meta.id) ?? [];
      for (const record of records) {
        byKey.set(combinedRecordKey(record), record);
      }
    }
    for (const record of importedHfRecords) {
      byKey.set(combinedRecordKey(record), record);
    }
    return Array.from(byKey.values());
  }

  return {
    rawBySource,
    importedHfRecords,
    sourceStatuses,

    getStatuses(): SyncSourceStatus[] {
      return UPSTREAM_SOURCES.map((meta) => ({
        ...(sourceStatuses.get(meta.id) ?? createInitialStatus(meta)),
      }));
    },

    setSourceSyncing(sourceId: UpstreamSyncSourceId): void {
      updateStatus(sourceId, {
        state: "syncing",
        error: null,
      });
    },

    setSourceReady(
      sourceId: UpstreamSyncSourceId,
      records: RawModelRecord[],
      syncedAt = new Date().toISOString(),
    ): void {
      const stored = [...records];
      rawBySource.set(sourceId, stored);
      if (sourceId === "huggingface" && importedHfRecords.length > 0) {
        for (const record of stored) {
          const existingIndex = importedIndexByKey.get(recordImportKey(record));
          if (existingIndex !== undefined) {
            importedHfRecords[existingIndex] = record;
          }
        }
      }
      updateStatus(sourceId, {
        state: "ready",
        modelCount: stored.length,
        benchmarkCount: countDistinctBenchmarks(stored),
        lastSyncedAt: syncedAt,
        error: null,
      });
    },

    setSourceError(sourceId: UpstreamSyncSourceId, errorMessage: string): void {
      updateStatus(sourceId, {
        state: "error",
        error: errorMessage,
      });
    },

    clearSource(sourceId: UpstreamSyncSourceId): void {
      const meta = UPSTREAM_SOURCE_META_MAP.get(sourceId)!;
      rawBySource.set(sourceId, []);
      sourceStatuses.set(sourceId, createInitialStatus(meta));
    },

    upsertImportedHfRecords(records: RawModelRecord[]): void {
      for (const record of records) {
        const key = recordImportKey(record);
        const existingIndex = importedIndexByKey.get(key);
        if (existingIndex !== undefined) {
          importedHfRecords[existingIndex] = record;
        } else {
          importedIndexByKey.set(key, importedHfRecords.length);
          importedHfRecords.push(record);
        }
      }
    },

    buildMergedCatalog(userState: UserState): CatalogResponse {
      const combinedRecords = collectDeduplicatedRawRecords();
      const resolved = resolveCatalog(
        combinedRecords,
        userState.customModels,
        userState.scoreOverrides,
      );
      const normalizedModels = normalizeCatalogMetrics(
        resolved.models,
        resolved.metrics,
      );

      const pinnedModelIds = new Set(
        userState.pinnedHfModels.map((entry) => entry.modelId),
      );
      const pinnedRepoIds = new Set(
        userState.pinnedHfModels
          .map((entry) => entry.hfRepoId.trim().toLowerCase())
          .filter(Boolean),
      );
      const matchesImported = createRecordMatcher(importedHfRecords);

      const models = normalizedModels.map((model) => {
        const isPinned =
          pinnedModelIds.has(model.id) ||
          (!model.isCustom &&
            model.variant === null &&
            model.hfRepoId !== undefined &&
            model.hfRepoId !== null &&
            pinnedRepoIds.has(model.hfRepoId.trim().toLowerCase())) ||
          matchesImported(model);

        return isPinned ? { ...model, isPinnedHf: true } : model;
      });

      return {
        models,
        metrics: resolved.metrics,
        syncSources: UPSTREAM_SOURCES.map((meta) => ({
          ...(sourceStatuses.get(meta.id) ?? createInitialStatus(meta)),
        })),
      };
    },

    findModelsForRecords(
      models: readonly CanonicalModel[],
      targetRecords: readonly RawModelRecord[],
    ): CanonicalModel[] {
      const matches = createRecordMatcher(targetRecords);
      return models.filter(matches);
    },
  };
}
