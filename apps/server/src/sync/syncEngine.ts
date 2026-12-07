import type {
  CanonicalModel,
  CatalogResponse,
  SyncSourceId,
  SyncSourceStatus,
  UserState,
} from "@model-compare/shared";
import { fetchArtificialAnalysis } from "../connectors/artificialAnalysis.js";
import { fetchEpochAi } from "../connectors/epochAi.js";
import {
  fetchHuggingFaceByIds,
  fetchHuggingFaceTopSlice,
} from "../connectors/huggingFace.js";
import { fetchLiveBench } from "../connectors/liveBench.js";
import { fetchModelsDev } from "../connectors/modelsDev.js";
import { fetchOpenRouter } from "../connectors/openrouter.js";
import type { RawModelRecord } from "../connectors/types.js";
import type { UserStateStore } from "../state/userStateStore.js";
import {
  createSessionCatalog,
  isUpstreamSyncSourceId,
  type SessionCatalog,
  UPSTREAM_SOURCES,
  type UpstreamSyncSourceId,
} from "./sessionCatalog.js";

export interface SyncConnectors {
  openrouter: () => Promise<RawModelRecord[]>;
  models_dev: () => Promise<RawModelRecord[]>;
  epoch_ai: () => Promise<RawModelRecord[]>;
  livebench: () => Promise<RawModelRecord[]>;
  huggingface: () => Promise<RawModelRecord[]>;
  artificial_analysis: (apiKey: string) => Promise<RawModelRecord[]>;
}

export interface SyncEngineDeps {
  connectors?: Partial<SyncConnectors>;
  fetchPinnedHf?: (hfIds: string[]) => Promise<RawModelRecord[]>;
  userStateStore: Pick<UserStateStore, "read">;
  catalog?: SessionCatalog;
}

export interface SyncEngine {
  syncAll(): Promise<void>;
  syncSource(sourceId: SyncSourceId): Promise<void>;
  importHfRecords(records: RawModelRecord[]): Promise<CanonicalModel[]>;
  getStatus(): SyncSourceStatus[];
  getMergedCatalog(): Promise<CatalogResponse>;
}

function formatErrorMessage(error: unknown, secretToRedact?: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  const trimmedSecret = secretToRedact?.trim();
  const sanitized =
    trimmedSecret && trimmedSecret.length > 0
      ? raw.replaceAll(trimmedSecret, "[REDACTED]")
      : raw;
  return sanitized.trim() || "Unknown sync error";
}

function mergeHuggingFaceRecords(
  topSlice: readonly RawModelRecord[],
  pinned: readonly RawModelRecord[],
): RawModelRecord[] {
  const byId = new Map<string, RawModelRecord>();
  for (const record of topSlice) {
    byId.set(record.sourceModelId.trim().toLowerCase(), record);
  }
  for (const record of pinned) {
    byId.set(record.sourceModelId.trim().toLowerCase(), record);
  }
  return Array.from(byId.values());
}

/**
 * Create a parallel upstream sync engine backed by an in-memory SessionCatalog
 * and live read-time merging against UserStateStore.
 */
export function createSyncEngine(deps: SyncEngineDeps): SyncEngine {
  const catalog = deps.catalog ?? createSessionCatalog();
  const connectors: SyncConnectors = {
    openrouter: deps.connectors?.openrouter ?? (() => fetchOpenRouter()),
    models_dev: deps.connectors?.models_dev ?? (() => fetchModelsDev()),
    epoch_ai: deps.connectors?.epoch_ai ?? (() => fetchEpochAi()),
    livebench: deps.connectors?.livebench ?? (() => fetchLiveBench()),
    huggingface:
      deps.connectors?.huggingface ?? (() => fetchHuggingFaceTopSlice()),
    artificial_analysis:
      deps.connectors?.artificial_analysis ??
      ((apiKey: string) => fetchArtificialAnalysis(apiKey)),
  };
  const fetchPinnedHf =
    deps.fetchPinnedHf ?? ((hfIds: string[]) => fetchHuggingFaceByIds(hfIds));

  let inFlightSyncAll: Promise<void> | null = null;
  const inFlightBySource = new Map<UpstreamSyncSourceId, Promise<void>>();
  let lastAaAttempt: { key: string | undefined; readFailed: boolean } = {
    key: undefined,
    readFailed: false,
  };

  function trackInFlight(
    sourceId: UpstreamSyncSourceId,
    task: Promise<void>,
  ): Promise<void> {
    const tracked = task.finally(() => {
      if (inFlightBySource.get(sourceId) === tracked) {
        inFlightBySource.delete(sourceId);
      }
    });
    inFlightBySource.set(sourceId, tracked);
    return tracked;
  }

  async function executeSimpleSource(
    sourceId: "openrouter" | "models_dev" | "epoch_ai" | "livebench",
  ): Promise<void> {
    catalog.setSourceSyncing(sourceId);
    try {
      const records = await connectors[sourceId]();
      catalog.setSourceReady(sourceId, records);
    } catch (error) {
      catalog.setSourceError(sourceId, formatErrorMessage(error));
    }
  }

  async function executeHuggingFace(
    readUserState: () => Promise<UserState>,
  ): Promise<void> {
    catalog.setSourceSyncing("huggingface");
    try {
      const userState = await readUserState();
      const pinnedIds = Array.from(
        new Set(
          userState.pinnedHfModels
            .map((entry) => entry.hfRepoId.trim())
            .filter(Boolean),
        ),
      );
      const [topSlice, pinned] = await Promise.all([
        connectors.huggingface(),
        pinnedIds.length > 0 ? fetchPinnedHf(pinnedIds) : Promise.resolve([]),
      ]);
      catalog.setSourceReady(
        "huggingface",
        mergeHuggingFaceRecords(topSlice, pinned),
      );
    } catch (error) {
      catalog.setSourceError("huggingface", formatErrorMessage(error));
    }
  }

  async function readAaKeySafely(
    readUserState: () => Promise<UserState>,
  ): Promise<{ state: UserState; apiKey: string | undefined } | null> {
    try {
      const userState = await readUserState();
      const apiKey = userState.settings.aaApiKey?.trim() || undefined;
      return { state: userState, apiKey };
    } catch (error) {
      lastAaAttempt = { key: undefined, readFailed: true };
      catalog.setSourceError("artificial_analysis", formatErrorMessage(error));
      return null;
    }
  }

  async function executeArtificialAnalysis(
    readUserState: () => Promise<UserState>,
  ): Promise<void> {
    const resolved = await readAaKeySafely(readUserState);
    if (!resolved) {
      return;
    }
    const { apiKey } = resolved;

    lastAaAttempt = { key: apiKey, readFailed: false };

    if (!apiKey) {
      catalog.clearSource("artificial_analysis");
      return;
    }

    catalog.setSourceSyncing("artificial_analysis");
    try {
      const records = await connectors.artificial_analysis(apiKey);
      catalog.setSourceReady("artificial_analysis", records);
    } catch (error) {
      catalog.setSourceError(
        "artificial_analysis",
        formatErrorMessage(error, apiKey),
      );
    }
  }

  function runSourceSync(
    sourceId: UpstreamSyncSourceId,
    readUserState: () => Promise<UserState>,
  ): Promise<void> {
    const existing = inFlightBySource.get(sourceId);
    if (existing) {
      if (sourceId !== "artificial_analysis") {
        return existing;
      }
      // If an AA key change occurs while an AA request is in flight, wait for
      // the older request to finish and re-check whether a sync with the latest key is needed.
      return trackInFlight(
        sourceId,
        existing.then(async () => {
          const priorAttempt = lastAaAttempt;
          const resolved = await readAaKeySafely(() =>
            deps.userStateStore.read(),
          );
          if (!resolved) {
            return;
          }
          if (priorAttempt.readFailed || resolved.apiKey !== priorAttempt.key) {
            await executeArtificialAnalysis(async () => resolved.state);
          }
        }),
      );
    }

    let task: Promise<void>;
    switch (sourceId) {
      case "openrouter":
      case "models_dev":
      case "epoch_ai":
      case "livebench":
        task = executeSimpleSource(sourceId);
        break;
      case "huggingface":
        task = executeHuggingFace(readUserState);
        break;
      case "artificial_analysis":
        task = executeArtificialAnalysis(readUserState);
        break;
    }

    return trackInFlight(sourceId, task);
  }

  return {
    syncAll(): Promise<void> {
      if (inFlightSyncAll) {
        return inFlightSyncAll;
      }

      let sharedReadPromise: Promise<UserState> | null = null;
      const readUserStateOnce = (): Promise<UserState> => {
        if (!sharedReadPromise) {
          sharedReadPromise = deps.userStateStore.read();
        }
        return sharedReadPromise;
      };

      const run = Promise.allSettled(
        UPSTREAM_SOURCES.map((meta) =>
          runSourceSync(meta.id, readUserStateOnce),
        ),
      )
        .then(() => undefined)
        .finally(() => {
          inFlightSyncAll = null;
        });

      inFlightSyncAll = run;
      return run;
    },

    async syncSource(sourceId: SyncSourceId): Promise<void> {
      if (!isUpstreamSyncSourceId(sourceId)) {
        return;
      }
      await runSourceSync(sourceId, () => deps.userStateStore.read());
    },

    async importHfRecords(records: RawModelRecord[]): Promise<CanonicalModel[]> {
      if (records.length === 0) {
        return [];
      }
      catalog.upsertImportedHfRecords(records);
      const userState = await deps.userStateStore.read();
      const merged = catalog.buildMergedCatalog(userState);
      return catalog.findModelsForRecords(merged.models, records);
    },

    getStatus(): SyncSourceStatus[] {
      return catalog.getStatuses();
    },

    async getMergedCatalog(): Promise<CatalogResponse> {
      const userState = await deps.userStateStore.read();
      return catalog.buildMergedCatalog(userState);
    },
  };
}
