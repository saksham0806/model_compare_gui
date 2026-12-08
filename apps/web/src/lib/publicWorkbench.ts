import { UserStateSchema } from "@model-compare/shared";
import { createApp } from "../../../server/src/app.js";
import type { RawModelRecord } from "../../../server/src/connectors/types.js";
import { createUserStateStoreWithStorage } from "../../../server/src/state/userState.js";
import { createSyncEngine } from "../../../server/src/sync/syncEngine.js";

const STATE_KEY = "model-compare-user-state";

async function upstreamRecords(
  source: string,
  options?: { query?: string; ids?: string[] },
): Promise<RawModelRecord[]> {
  const params = new URLSearchParams({ source });
  if (options?.query !== undefined) {
    params.set("q", options.query);
  }

  const response = await fetch(`/api/upstream?${params}`, {
    signal: AbortSignal.timeout(30_000),
    ...(options?.ids ? {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: options.ids }),
    } : {}),
  });
  const data = await response.json() as { records?: RawModelRecord[]; error?: string };
  if (!response.ok || !Array.isArray(data.records)) {
    throw new Error(data.error ?? `Request failed (${response.status})`);
  }
  return data.records;
}

export function createPublicWorkbench() {
  let storage: Storage | null | undefined;
  let temporaryState: string | null = null;

  const userStateStore = createUserStateStoreWithStorage({
    async read() {
      let value: string | null;
      if (storage === null) {
        value = temporaryState;
      } else if (storage) {
        value = storage.getItem(STATE_KEY);
      } else {
        try {
          const availableStorage = localStorage;
          value = availableStorage.getItem(STATE_KEY);
          storage = availableStorage;
        } catch (error) {
          if (!(error instanceof DOMException) || error.name !== "SecurityError") {
            throw error;
          }
          storage = null;
          value = temporaryState;
        }
      }
      return UserStateSchema.parse(value === null ? {} : JSON.parse(value));
    },
    async write(state) {
      const value = JSON.stringify(state);
      if (storage === null) {
        temporaryState = value;
      } else {
        (storage ?? localStorage).setItem(STATE_KEY, value);
      }
    },
    async withWriteLock(operation) {
      if (navigator.locks) {
        return navigator.locks.request(STATE_KEY, operation);
      }
      // shortcut: browsers without Web Locks can race across tabs; upgrade to IndexedDB transactions when needed.
      return operation();
    },
  });

  const syncEngine = createSyncEngine({
    userStateStore,
    connectors: {
      openrouter: () => upstreamRecords("openrouter"),
      models_dev: () => upstreamRecords("models_dev"),
      epoch_ai: () => upstreamRecords("epoch_ai"),
      livebench: () => upstreamRecords("livebench"),
      huggingface: () => upstreamRecords("huggingface"),
      artificial_analysis: async () => {
        throw new Error("Artificial Analysis is unavailable in this workbench");
      },
    },
    async fetchPinnedHf(ids) {
      const records: RawModelRecord[] = [];
      for (let start = 0; start < ids.length; start += 20) {
        records.push(...await upstreamRecords("huggingface_pinned", {
          ids: ids.slice(start, start + 20),
        }));
      }
      return records;
    },
  });

  const app = createApp({
    userStateStore,
    syncEngine,
    searchHuggingFace: (query) => upstreamRecords("huggingface_search", { query }),
    allowArtificialAnalysisKey: false,
  });
  void syncEngine.syncAll();
  return app;
}

let publicWorkbench: ReturnType<typeof createPublicWorkbench> | undefined;

export function getPublicWorkbench() {
  publicWorkbench ??= createPublicWorkbench();
  return publicWorkbench;
}
