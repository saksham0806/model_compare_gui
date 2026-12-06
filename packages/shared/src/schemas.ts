import { z } from "zod";

export const MetricCategorySchema = z.enum([
  "coding",
  "reasoning",
  "math",
  "general",
  "ops",
]);
export type MetricCategory = z.infer<typeof MetricCategorySchema>;

export const MetricUnitSchema = z.enum([
  "%",
  "index",
  "elo",
  "usd_per_1m",
  "tokens",
  "tok_per_s",
  "seconds",
]);
export type MetricUnit = z.infer<typeof MetricUnitSchema>;

export const MetricDefinitionSchema = z.object({
  key: z.string(),
  label: z.string(),
  category: MetricCategorySchema,
  unit: MetricUnitSchema,
  higherIsBetter: z.boolean(),
  scaleMax: z.number().nullable(),
  description: z.string().optional(),
});
export type MetricDefinition = z.infer<typeof MetricDefinitionSchema>;

export const SyncSourceIdSchema = z.enum([
  "openrouter",
  "models_dev",
  "epoch_ai",
  "livebench",
  "huggingface",
  "artificial_analysis",
  "user_custom",
]);
export type SyncSourceId = z.infer<typeof SyncSourceIdSchema>;

export const ScoreObservationSchema = z.object({
  source: SyncSourceIdSchema,
  rawValue: z.number(),
  unit: MetricUnitSchema,
  evaluatedAt: z.string().nullable().optional(),
  sourceUrl: z.string().nullable().optional(),
  isUserOverride: z.boolean().default(false),
  note: z.string().optional(),
});
export type ScoreObservation = z.infer<typeof ScoreObservationSchema>;

export const PriceRangeSchema = z.object({
  min: z.number(),
  max: z.number(),
});
export type PriceRange = z.infer<typeof PriceRangeSchema>;

export const MetricCellSchema = z.object({
  value: z.number().nullable(),
  normalized: z.number().nullable(),
  isInherited: z.boolean(),
  isOverridden: z.boolean(),
  priceRange: PriceRangeSchema.optional(),
  observations: z.array(ScoreObservationSchema),
});
export type MetricCell = z.infer<typeof MetricCellSchema>;

export const CanonicalModelSchema = z.object({
  id: z.string(),
  familyId: z.string(),
  name: z.string(),
  creator: z.string(),
  variant: z.string().nullable(),
  isOpenWeights: z.boolean(),
  isCustom: z.boolean(),
  isPinnedHf: z.boolean().optional(),
  hfRepoId: z.string().nullable().optional(),
  parameterCount: z.number().nullable().optional(),
  license: z.string().nullable().optional(),
  contextLength: z.number().nullable().optional(),
  maxOutputTokens: z.number().nullable().optional(),
  releaseDate: z.string().nullable().optional(),
  modalities: z.array(z.string()).optional(),
  metrics: z.record(z.string(), MetricCellSchema),
});
export type CanonicalModel = z.infer<typeof CanonicalModelSchema>;

export const SyncSourceStateSchema = z.enum([
  "pending",
  "syncing",
  "ready",
  "error",
]);
export type SyncSourceState = z.infer<typeof SyncSourceStateSchema>;

export const SyncSourceStatusSchema = z.object({
  id: SyncSourceIdSchema,
  label: z.string(),
  state: SyncSourceStateSchema,
  modelCount: z.number().int().nonnegative(),
  benchmarkCount: z.number().int().nonnegative(),
  lastSyncedAt: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
  attributionUrl: z.string(),
});
export type SyncSourceStatus = z.infer<typeof SyncSourceStatusSchema>;

export const PoolPresetSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  modelIds: z.array(z.string()),
  baselineModelId: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PoolPreset = z.infer<typeof PoolPresetSchema>;

export const PinnedHfModelSchema = z.object({
  modelId: z.string(),
  hfRepoId: z.string(),
  lastReferencedAt: z.string(),
});
export type PinnedHfModel = z.infer<typeof PinnedHfModelSchema>;

export const CustomModelSpecsSchema = z.object({
  contextLength: z.number().nullable().optional(),
  maxOutputTokens: z.number().nullable().optional(),
  inputPricePer1M: z.number().nullable().optional(),
  outputPricePer1M: z.number().nullable().optional(),
  releaseDate: z.string().nullable().optional(),
  modalities: z.array(z.string()).optional(),
});
export type CustomModelSpecs = z.infer<typeof CustomModelSpecsSchema>;

export const CustomModelSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  creator: z.string().min(1),
  variant: z.string().nullable().default(null),
  isOpenWeights: z.boolean().default(false),
  specs: CustomModelSpecsSchema.default({}),
  createdAt: z.string(),
});
export type CustomModel = z.infer<typeof CustomModelSchema>;

export const ScoreOverrideSchema = z.object({
  modelId: z.string(),
  metricKey: z.string(),
  value: z.number(),
  note: z.string().optional(),
  updatedAt: z.string(),
});
export type ScoreOverride = z.infer<typeof ScoreOverrideSchema>;

export const ThemeModeSchema = z.enum(["dark", "light"]);
export type ThemeMode = z.infer<typeof ThemeModeSchema>;

export const AppSettingsSchema = z.object({
  theme: ThemeModeSchema.default("dark"),
  defaultShowSparse: z.boolean().default(false),
  aaApiKey: z.string().optional(),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const PublicSettingsSchema = z.object({
  theme: ThemeModeSchema.default("dark"),
  defaultShowSparse: z.boolean().default(false),
  hasAaApiKey: z.boolean(),
  aaApiKeyMasked: z.string().nullable(),
});
export type PublicSettings = z.infer<typeof PublicSettingsSchema>;

export const UserStateSchema = z.object({
  pools: z.array(PoolPresetSchema).default([]),
  pinnedHfModels: z.array(PinnedHfModelSchema).default([]),
  customModels: z.array(CustomModelSchema).default([]),
  scoreOverrides: z.array(ScoreOverrideSchema).default([]),
  settings: AppSettingsSchema.default({
    theme: "dark",
    defaultShowSparse: false,
  }),
});
export type UserState = z.infer<typeof UserStateSchema>;

export const CatalogResponseSchema = z.object({
  models: z.array(CanonicalModelSchema),
  metrics: z.array(MetricDefinitionSchema),
  syncSources: z.array(SyncSourceStatusSchema),
});
export type CatalogResponse = z.infer<typeof CatalogResponseSchema>;
