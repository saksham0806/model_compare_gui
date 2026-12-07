import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  type AppSettings,
  AppSettingsSchema,
  type CustomModel,
  CustomModelSchema,
  type CustomModelSpecs,
  type PinnedHfModel,
  PinnedHfModelSchema,
  type PoolPreset,
  PoolPresetSchema,
  type PublicSettings,
  PublicSettingsSchema,
  type ScoreOverride,
  ScoreOverrideSchema,
  type UserState,
  UserStateSchema,
} from "@model-compare/shared";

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

export interface UpdateSettingsResult {
  settings: PublicSettings;
  aaApiKeyChanged: boolean;
}

export interface UserStateStore {
  read(): Promise<UserState>;
  getPublicSettings(): Promise<PublicSettings>;
  updateSettings(patch: Partial<AppSettings>): Promise<PublicSettings>;
  updateSettingsWithChange(
    patch: Partial<AppSettings>
  ): Promise<UpdateSettingsResult>;
  createPool(input: CreatePoolInput): Promise<PoolPreset>;
  updatePool(id: string, patch: UpdatePoolInput): Promise<PoolPreset>;
  deletePool(id: string): Promise<boolean>;
  upsertCustomModel(input: UpsertCustomModelInput): Promise<CustomModel>;
  deleteCustomModel(id: string): Promise<boolean>;
  upsertScoreOverride(input: UpsertScoreOverrideInput): Promise<ScoreOverride>;
  deleteScoreOverride(modelId: string, metricKey: string): Promise<boolean>;
  pinHfModels(refs: PinnedHfModel[]): Promise<PinnedHfModel[]>;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "ENOENT"
  );
}

/** Mask secret API keys by keeping at most the first 4 and last 4 characters. */
export function maskApiKey(key?: string): string | null {
  if (!key) {
    return null;
  }
  if (key.length < 10) {
    return "****";
  }
  return `${key.slice(0, 4)}...${key.slice(-4)}`;
}

function toPublicSettings(settings: AppSettings): PublicSettings {
  const key = settings.aaApiKey?.trim();
  const hasAaApiKey = Boolean(key && key.length > 0);
  return PublicSettingsSchema.parse({
    theme: settings.theme,
    defaultShowSparse: settings.defaultShowSparse,
    hasAaApiKey,
    aaApiKeyMasked: hasAaApiKey ? maskApiKey(key) : null,
  });
}

/**
 * Create an atomic, mutex-serialized JSON store for local user state.
 */
export function createUserStateStore(filePath: string): UserStateStore {
  let writeQueue: Promise<void> = Promise.resolve();

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = writeQueue.then(operation, operation);
    // Keep the queue alive even if a caller's operation fails validation or I/O.
    writeQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async function readFromDisk(): Promise<UserState> {
    try {
      const raw = await readFile(filePath, "utf8");
      return UserStateSchema.parse(JSON.parse(raw));
    } catch (error) {
      if (isEnoent(error)) {
        return UserStateSchema.parse({});
      }
      throw error;
    }
  }

  async function writeAtomic(candidate: UserState): Promise<UserState> {
    const validated = UserStateSchema.parse(candidate);
    await mkdir(dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(
        tmpPath,
        `${JSON.stringify(validated, null, 2)}\n`,
        "utf8"
      );
      await rename(tmpPath, filePath);
      return validated;
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined);
      throw error;
    }
  }

  function mutate<T>(
    updater: (current: UserState) => { state: UserState; result: T; changed?: boolean }
  ): Promise<T> {
    return enqueue(async () => {
      const current = await readFromDisk();
      const { state, result, changed = true } = updater(current);
      if (changed) {
        await writeAtomic(state);
      }
      return result;
    });
  }

  function applySettingsPatch(
    patch: Partial<AppSettings>
  ): Promise<UpdateSettingsResult> {
    return mutate((current) => {
      const prevKey = current.settings.aaApiKey?.trim() ?? "";
      const nextSettings: AppSettings = {
        theme: patch.theme ?? current.settings.theme,
        defaultShowSparse:
          patch.defaultShowSparse ?? current.settings.defaultShowSparse,
      };
      const nextKey =
        patch.aaApiKey !== undefined
          ? patch.aaApiKey.trim()
          : current.settings.aaApiKey;
      if (nextKey) {
        nextSettings.aaApiKey = nextKey;
      }
      const validatedSettings = AppSettingsSchema.parse(nextSettings);
      const nextState: UserState = {
        ...current,
        settings: validatedSettings,
      };
      return {
        state: nextState,
        result: {
          settings: toPublicSettings(validatedSettings),
          aaApiKeyChanged:
            patch.aaApiKey !== undefined && (nextKey ?? "") !== prevKey,
        },
      };
    });
  }

  return {
    read(): Promise<UserState> {
      return enqueue(() => readFromDisk());
    },

    async getPublicSettings(): Promise<PublicSettings> {
      const state = await enqueue(() => readFromDisk());
      return toPublicSettings(state.settings);
    },

    updateSettings(patch: Partial<AppSettings>): Promise<PublicSettings> {
      return applySettingsPatch(patch).then((result) => result.settings);
    },

    updateSettingsWithChange(
      patch: Partial<AppSettings>
    ): Promise<UpdateSettingsResult> {
      return applySettingsPatch(patch);
    },

    createPool(input: CreatePoolInput): Promise<PoolPreset> {
      return mutate((current) => {
        const now = new Date().toISOString();
        const created = PoolPresetSchema.parse({
          id: randomUUID(),
          name: input.name,
          modelIds: input.modelIds,
          baselineModelId: input.baselineModelId ?? null,
          isActive: input.isActive ?? false,
          createdAt: now,
          updatedAt: now,
        });
        const existingPools = created.isActive
          ? current.pools.map((pool) => ({ ...pool, isActive: false }))
          : current.pools;
        return {
          state: {
            ...current,
            pools: [...existingPools, created],
          },
          result: created,
        };
      });
    },

    updatePool(id: string, patch: UpdatePoolInput): Promise<PoolPreset> {
      return mutate((current) => {
        const targetIndex = current.pools.findIndex((pool) => pool.id === id);
        if (targetIndex === -1) {
          throw new Error(`Pool not found: ${id}`);
        }
        const existing = current.pools[targetIndex]!;
        const updated = PoolPresetSchema.parse({
          ...existing,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.modelIds !== undefined ? { modelIds: patch.modelIds } : {}),
          ...(patch.baselineModelId !== undefined
            ? { baselineModelId: patch.baselineModelId }
            : {}),
          ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
          updatedAt: new Date().toISOString(),
        });
        const nextPools = current.pools.map((pool, index) => {
          if (index === targetIndex) {
            return updated;
          }
          if (updated.isActive && pool.isActive) {
            return { ...pool, isActive: false };
          }
          return pool;
        });
        return {
          state: {
            ...current,
            pools: nextPools,
          },
          result: updated,
        };
      });
    },

    deletePool(id: string): Promise<boolean> {
      return mutate((current) => {
        const nextPools = current.pools.filter((pool) => pool.id !== id);
        const changed = nextPools.length !== current.pools.length;
        return {
          state: {
            ...current,
            pools: nextPools,
          },
          result: changed,
          changed,
        };
      });
    },

    upsertCustomModel(input: UpsertCustomModelInput): Promise<CustomModel> {
      return mutate((current) => {
        const existingIndex = input.id
          ? current.customModels.findIndex((model) => model.id === input.id)
          : -1;
        const existing =
          existingIndex >= 0 ? current.customModels[existingIndex] : undefined;
        const model = CustomModelSchema.parse({
          id: input.id ?? existing?.id ?? `custom/${randomUUID()}`,
          name: input.name,
          creator: input.creator,
          variant: input.variant ?? null,
          isOpenWeights: input.isOpenWeights ?? false,
          specs: input.specs ?? {},
          createdAt:
            input.createdAt ?? existing?.createdAt ?? new Date().toISOString(),
        });
        const nextModels =
          existingIndex >= 0
            ? current.customModels.map((item, index) =>
                index === existingIndex ? model : item
              )
            : [...current.customModels, model];
        return {
          state: {
            ...current,
            customModels: nextModels,
          },
          result: model,
        };
      });
    },

    deleteCustomModel(id: string): Promise<boolean> {
      return mutate((current) => {
        const nextModels = current.customModels.filter((model) => model.id !== id);
        const changed = nextModels.length !== current.customModels.length;
        return {
          state: {
            ...current,
            customModels: nextModels,
          },
          result: changed,
          changed,
        };
      });
    },

    upsertScoreOverride(input: UpsertScoreOverrideInput): Promise<ScoreOverride> {
      return mutate((current) => {
        const override = ScoreOverrideSchema.parse({
          modelId: input.modelId,
          metricKey: input.metricKey,
          value: input.value,
          ...(input.note !== undefined ? { note: input.note } : {}),
          updatedAt: new Date().toISOString(),
        });
        const existingIndex = current.scoreOverrides.findIndex(
          (item) =>
            item.modelId === override.modelId &&
            item.metricKey === override.metricKey
        );
        const nextOverrides =
          existingIndex >= 0
            ? current.scoreOverrides.map((item, index) =>
                index === existingIndex ? override : item
              )
            : [...current.scoreOverrides, override];
        return {
          state: {
            ...current,
            scoreOverrides: nextOverrides,
          },
          result: override,
        };
      });
    },

    deleteScoreOverride(modelId: string, metricKey: string): Promise<boolean> {
      return mutate((current) => {
        const nextOverrides = current.scoreOverrides.filter(
          (item) => !(item.modelId === modelId && item.metricKey === metricKey)
        );
        const changed = nextOverrides.length !== current.scoreOverrides.length;
        return {
          state: {
            ...current,
            scoreOverrides: nextOverrides,
          },
          result: changed,
          changed,
        };
      });
    },

    pinHfModels(refs: PinnedHfModel[]): Promise<PinnedHfModel[]> {
      return mutate((current) => {
        if (refs.length === 0) {
          return {
            state: current,
            result: current.pinnedHfModels,
            changed: false,
          };
        }
        const parsedRefs = refs.map((ref) => PinnedHfModelSchema.parse(ref));
        const nextPinned = [...current.pinnedHfModels];
        for (const ref of parsedRefs) {
          const existingIndex = nextPinned.findIndex(
            (item) => item.modelId === ref.modelId
          );
          if (existingIndex >= 0) {
            nextPinned[existingIndex] = ref;
          } else {
            nextPinned.push(ref);
          }
        }
        return {
          state: {
            ...current,
            pinnedHfModels: nextPinned,
          },
          result: nextPinned,
        };
      });
    },
  };
}
