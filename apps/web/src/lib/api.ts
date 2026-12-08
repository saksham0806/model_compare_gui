import type {
  CanonicalModel,
  CatalogResponse,
  CustomModel,
  CustomModelSpecs,
  PoolPreset,
  PublicSettings,
  ScoreOverride,
  SyncSourceId,
  SyncSourceStatus,
  ThemeMode,
} from "@model-compare/shared";

export interface HfSearchResult {
  hfRepoId: string;
  rawName: string;
  creator: string;
  averageScore: number | null;
  record: unknown;
}

export interface CreatePoolInput {
  name: string;
  modelIds: string[];
  baselineModelId?: string | null;
  isActive?: boolean;
}

export interface UpdatePoolInput {
  name?: string;
  modelIds?: string[];
  baselineModelId?: string | null;
  isActive?: boolean;
}

export interface UpsertCustomModelInput {
  id?: string;
  name: string;
  creator: string;
  variant?: string | null;
  isOpenWeights?: boolean;
  specs?: CustomModelSpecs;
  createdAt?: string;
}

export interface UpsertScoreOverrideInput {
  modelId: string;
  metricKey: string;
  value: number;
  note?: string;
}

export interface UpdateSettingsInput {
  theme?: ThemeMode;
  defaultShowSparse?: boolean;
  aaApiKey?: string;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function requestJson<T>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = import.meta.env.VITE_PUBLIC_WORKBENCH === "1"
    ? await (await import("./publicWorkbench.js")).getPublicWorkbench().request(url, { ...init, headers })
    : await fetch(url, { ...init, headers });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = (await response.json()) as { error?: unknown };
      if (typeof data?.error === "string" && data.error.trim().length > 0) {
        message = data.error;
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as T;
}

export const api = {
  async getSyncStatus(): Promise<SyncSourceStatus[]> {
    const data = await requestJson<{ syncSources: SyncSourceStatus[] }>(
      "/api/sync/status",
    );
    return data.syncSources;
  },

  async triggerSync(sourceId?: SyncSourceId): Promise<SyncSourceStatus[]> {
    const data = await requestJson<{ status: SyncSourceStatus[] }>(
      "/api/sync",
      {
        method: "POST",
        body: JSON.stringify(sourceId ? { sourceId } : {}),
      },
    );
    return data.status;
  },

  async getCatalog(): Promise<CatalogResponse> {
    return requestJson<CatalogResponse>("/api/models");
  },

  async searchHf(query: string): Promise<HfSearchResult[]> {
    const params = new URLSearchParams({ q: query });
    const data = await requestJson<{ results: HfSearchResult[] }>(
      `/api/hf-search?${params.toString()}`,
    );
    return data.results;
  },

  async importHfRecord(record: unknown): Promise<CanonicalModel[]> {
    const data = await requestJson<{ imported: CanonicalModel[] }>(
      "/api/hf-import",
      {
        method: "POST",
        body: JSON.stringify({ record }),
      },
    );
    return data.imported;
  },

  async getPools(): Promise<PoolPreset[]> {
    const data = await requestJson<{ pools: PoolPreset[] }>("/api/pools");
    return data.pools;
  },

  async createPool(input: CreatePoolInput): Promise<PoolPreset> {
    const data = await requestJson<{ pool: PoolPreset }>("/api/pools", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.pool;
  },

  async updatePool(id: string, input: UpdatePoolInput): Promise<PoolPreset> {
    const data = await requestJson<{ pool: PoolPreset }>(
      `/api/pools/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
    );
    return data.pool;
  },

  async deletePool(id: string): Promise<void> {
    await requestJson<{ deleted: true }>(
      `/api/pools/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
      },
    );
  },

  async upsertCustomModel(
    input: UpsertCustomModelInput,
  ): Promise<CustomModel> {
    const data = await requestJson<{ model: CustomModel }>(
      "/api/custom-models",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    return data.model;
  },

  async deleteCustomModel(id: string): Promise<void> {
    await requestJson<{ deleted: true }>(
      `/api/custom-models/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
      },
    );
  },

  async upsertScoreOverride(
    input: UpsertScoreOverrideInput,
  ): Promise<ScoreOverride> {
    const data = await requestJson<{ override: ScoreOverride }>(
      "/api/score-overrides",
      {
        method: "PUT",
        body: JSON.stringify(input),
      },
    );
    return data.override;
  },

  async deleteScoreOverride(
    modelId: string,
    metricKey: string,
  ): Promise<void> {
    const params = new URLSearchParams({ modelId, metricKey });
    await requestJson<{ deleted: true }>(
      `/api/score-overrides?${params.toString()}`,
      {
        method: "DELETE",
      },
    );
  },

  async getSettings(): Promise<PublicSettings> {
    return requestJson<PublicSettings>("/api/settings");
  },

  async updateSettings(input: UpdateSettingsInput): Promise<PublicSettings> {
    return requestJson<PublicSettings>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },
};
