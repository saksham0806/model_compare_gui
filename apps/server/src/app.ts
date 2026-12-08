import {
  type CanonicalModel,
  CustomModelSpecsSchema,
  MetricUnitSchema,
  type PublicSettings,
  SyncSourceIdSchema,
  ThemeModeSchema,
} from "@model-compare/shared";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { searchHuggingFace } from "./connectors/huggingFace.js";
import type { RawModelRecord } from "./connectors/types.js";
import type { UserStateStore } from "./state/userStateStore.js";
import { isUpstreamSyncSourceId } from "./sync/sessionCatalog.js";
import type { SyncEngine } from "./sync/syncEngine.js";

export interface AppDeps {
  userStateStore: UserStateStore;
  syncEngine: SyncEngine;
  allowArtificialAnalysisKey?: boolean;
  searchHuggingFace?: (
    query: string,
    timeoutMs?: number,
  ) => Promise<RawModelRecord[]>;
}

const RawPricingSchema = z.object({
  inputPer1M: z.number().finite().nonnegative(),
  outputPer1M: z.number().finite().nonnegative(),
  hostId: z.string().optional(),
  isFirstParty: z.boolean().optional(),
});

const RawModelScoreSchema = z.object({
  metricKey: z.string().min(1),
  value: z.number().finite(),
  unit: MetricUnitSchema,
  evaluatedAt: z.string().optional(),
  sourceUrl: z.string(),
});

const HfImportRecordSchema = z
  .object({
    source: z.literal("huggingface"),
    sourceModelId: z.string().trim().min(1),
    rawName: z.string().trim().min(1),
    creator: z.string().trim().min(1),
    releaseDate: z.string().optional(),
    isOpenWeights: z.boolean().optional(),
    contextLength: z.number().finite().optional(),
    maxOutputTokens: z.number().finite().optional(),
    modalities: z.array(z.string()).optional(),
    hfRepoId: z.string().trim().min(1).optional(),
    parameterCount: z.number().finite().optional(),
    license: z.string().optional(),
    pricing: RawPricingSchema.optional(),
    scores: z.array(RawModelScoreSchema),
  })
  .transform((record) => ({
    ...record,
    hfRepoId: record.hfRepoId ?? record.sourceModelId,
  }));

const SyncBodySchema = z.object({
  sourceId: SyncSourceIdSchema.optional(),
});

const HfImportBodySchema = z.object({
  record: HfImportRecordSchema,
});

const CreatePoolBodySchema = z.object({
  name: z.string().trim().min(1),
  modelIds: z.array(z.string().min(1)),
  baselineModelId: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

const UpdatePoolBodySchema = z.object({
  name: z.string().trim().min(1).optional(),
  modelIds: z.array(z.string().min(1)).optional(),
  baselineModelId: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

const CustomModelSpecsBodySchema = CustomModelSpecsSchema.extend({
  contextLength: z.number().finite().nonnegative().nullable().optional(),
  maxOutputTokens: z.number().finite().nonnegative().nullable().optional(),
  inputPricePer1M: z.number().finite().nonnegative().nullable().optional(),
  outputPricePer1M: z.number().finite().nonnegative().nullable().optional(),
});

const UpsertCustomModelBodySchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^custom\/[^\s/]+$/)
    .optional(),
  name: z.string().trim().min(1),
  creator: z.string().trim().min(1),
  variant: z.string().nullable().optional(),
  isOpenWeights: z.boolean().optional(),
  specs: CustomModelSpecsBodySchema.optional(),
  createdAt: z.string().optional(),
});

const UpsertScoreOverrideBodySchema = z.object({
  modelId: z.string().min(1),
  metricKey: z.string().min(1),
  value: z.number().finite(),
  note: z.string().optional(),
});

const DeleteScoreOverrideSchema = z.object({
  modelId: z.string().min(1),
  metricKey: z.string().min(1),
});

const UpdateSettingsBodySchema = z.object({
  theme: ThemeModeSchema.optional(),
  defaultShowSparse: z.boolean().optional(),
  aaApiKey: z.string().optional(),
});

type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: Response };

async function readJsonPayload(
  c: Context,
  options: { allowEmpty?: boolean } = {},
): Promise<ParseResult<unknown>> {
  const rawText = await c.req.text();
  if (!rawText.trim()) {
    if (options.allowEmpty) {
      return { ok: true, data: {} };
    }
    return {
      ok: false,
      response: c.json({ error: "Request body is required" }, 400),
    };
  }
  try {
    return { ok: true, data: JSON.parse(rawText) as unknown };
  } catch {
    return {
      ok: false,
      response: c.json({ error: "Invalid JSON body" }, 400),
    };
  }
}

async function parseJsonBody<TSchema extends z.ZodTypeAny>(
  c: Context,
  schema: TSchema,
  options: { allowEmpty?: boolean } = {},
): Promise<ParseResult<z.infer<TSchema>>> {
  const rawResult = await readJsonPayload(c, options);
  if (!rawResult.ok) {
    return rawResult;
  }
  const parsed = schema.safeParse(rawResult.data);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json(
        {
          error: "Invalid request payload",
          details: parsed.error.flatten(),
        },
        400,
      ),
    };
  }
  return { ok: true, data: parsed.data };
}

async function pinReferencedHfModels(
  deps: AppDeps,
  candidateIds: Iterable<string | null | undefined>,
): Promise<void> {
  const targetIds = new Set<string>();
  for (const id of candidateIds) {
    if (typeof id === "string" && id.trim().length > 0) {
      targetIds.add(id);
    }
  }
  if (targetIds.size === 0) {
    return;
  }

  const catalog = await deps.syncEngine.getMergedCatalog();
  const byId = new Map<string, CanonicalModel>(
    catalog.models.map((model) => [model.id, model]),
  );
  const now = new Date().toISOString();
  const refs = [];

  for (const id of targetIds) {
    const model = byId.get(id);
    const repoId = model?.hfRepoId?.trim();
    if (model?.isPinnedHf && repoId) {
      refs.push({
        modelId: model.id,
        hfRepoId: repoId,
        lastReferencedAt: now,
      });
    }
  }

  if (refs.length > 0) {
    await deps.userStateStore.pinHfModels(refs);
  }
}

/**
 * Create the Hono REST API application for model catalog, sync, HF lookup,
 * persistent pools, custom models, score overrides, and settings.
 */
export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const searchHf = deps.searchHuggingFace ?? searchHuggingFace;

  app.onError((error, c) => {
    const message =
      error instanceof Error ? error.message : "Internal server error";
    return c.json({ error: message }, 500);
  });

  app.get("/api/sync/status", (c) => {
    return c.json({ syncSources: deps.syncEngine.getStatus() });
  });

  app.post("/api/sync", async (c) => {
    const parsed = await parseJsonBody(c, SyncBodySchema, { allowEmpty: true });
    if (!parsed.ok) {
      return parsed.response;
    }

    const { sourceId } = parsed.data;
    if (sourceId !== undefined) {
      if (
        !isUpstreamSyncSourceId(sourceId) ||
        (deps.allowArtificialAnalysisKey === false && sourceId === "artificial_analysis")
      ) {
        return c.json(
          { error: `Source '${sourceId}' cannot be synced` },
          400,
        );
      }
      await deps.syncEngine.syncSource(sourceId);
    } else {
      await deps.syncEngine.syncAll();
    }

    return c.json({ status: deps.syncEngine.getStatus() });
  });

  app.get("/api/models", async (c) => {
    const catalog = await deps.syncEngine.getMergedCatalog();
    return c.json(catalog);
  });

  app.get("/api/hf-search", async (c) => {
    const query = c.req.query("q")?.trim() ?? "";
    if (!query) {
      return c.json({ error: "Query parameter 'q' is required" }, 400);
    }

    try {
      const records = await searchHf(query);
      const results = records.map((record) => ({
        hfRepoId: record.hfRepoId ?? record.sourceModelId,
        rawName: record.rawName,
        creator: record.creator,
        averageScore:
          record.scores.find((s) => s.metricKey === "hf_average")?.value ??
          null,
        record,
      }));
      return c.json({ results });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Hugging Face search failed";
      return c.json({ error: message }, 502);
    }
  });

  app.post("/api/hf-import", async (c) => {
    const parsed = await parseJsonBody(c, HfImportBodySchema);
    if (!parsed.ok) {
      return parsed.response;
    }

    const imported = await deps.syncEngine.importHfRecords([
      parsed.data.record,
    ]);
    return c.json({ imported });
  });

  app.get("/api/pools", async (c) => {
    const state = await deps.userStateStore.read();
    return c.json({ pools: state.pools });
  });

  app.post("/api/pools", async (c) => {
    const parsed = await parseJsonBody(c, CreatePoolBodySchema);
    if (!parsed.ok) {
      return parsed.response;
    }

    const pool = await deps.userStateStore.createPool(parsed.data);
    await pinReferencedHfModels(deps, [
      ...pool.modelIds,
      pool.baselineModelId,
    ]);
    return c.json({ pool }, 201);
  });

  app.patch("/api/pools/:id", async (c) => {
    const id = c.req.param("id");
    const parsed = await parseJsonBody(c, UpdatePoolBodySchema);
    if (!parsed.ok) {
      return parsed.response;
    }

    try {
      const pool = await deps.userStateStore.updatePool(id, parsed.data);
      await pinReferencedHfModels(deps, [
        ...pool.modelIds,
        pool.baselineModelId,
      ]);
      return c.json({ pool });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith("Pool not found:")
      ) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.delete("/api/pools/:id", async (c) => {
    const id = c.req.param("id");
    const deleted = await deps.userStateStore.deletePool(id);
    if (!deleted) {
      return c.json({ error: `Pool not found: ${id}` }, 404);
    }
    return c.json({ deleted: true });
  });

  app.post("/api/custom-models", async (c) => {
    const parsed = await parseJsonBody(c, UpsertCustomModelBodySchema);
    if (!parsed.ok) {
      return parsed.response;
    }

    const model = await deps.userStateStore.upsertCustomModel(parsed.data);
    return c.json({ model }, 201);
  });

  app.delete("/api/custom-models/*", async (c) => {
    const prefix = "/api/custom-models/";
    const rawTail = c.req.path.startsWith(prefix)
      ? c.req.path.slice(prefix.length)
      : "";
    let id: string;
    try {
      id = decodeURIComponent(rawTail).trim();
    } catch {
      return c.json({ error: "Invalid model ID encoding" }, 400);
    }
    if (!id) {
      return c.json({ error: "Model ID is required" }, 400);
    }

    const deleted = await deps.userStateStore.deleteCustomModel(id);
    if (!deleted) {
      return c.json({ error: `Custom model not found: ${id}` }, 404);
    }
    return c.json({ deleted: true });
  });

  app.put("/api/score-overrides", async (c) => {
    const parsed = await parseJsonBody(c, UpsertScoreOverrideBodySchema);
    if (!parsed.ok) {
      return parsed.response;
    }

    const override = await deps.userStateStore.upsertScoreOverride(parsed.data);
    await pinReferencedHfModels(deps, [override.modelId]);
    return c.json({ override });
  });

  app.delete("/api/score-overrides", async (c) => {
    const queryModelId = c.req.query("modelId");
    const queryMetricKey = c.req.query("metricKey");

    let target: { modelId: string; metricKey: string };
    if (queryModelId !== undefined || queryMetricKey !== undefined) {
      const parsed = DeleteScoreOverrideSchema.safeParse({
        modelId: queryModelId,
        metricKey: queryMetricKey,
      });
      if (!parsed.success) {
        return c.json(
          {
            error: "Both modelId and metricKey are required",
            details: parsed.error.flatten(),
          },
          400,
        );
      }
      target = parsed.data;
    } else {
      const parsed = await parseJsonBody(c, DeleteScoreOverrideSchema);
      if (!parsed.ok) {
        return parsed.response;
      }
      target = parsed.data;
    }

    const deleted = await deps.userStateStore.deleteScoreOverride(
      target.modelId,
      target.metricKey,
    );
    if (!deleted) {
      return c.json({ error: "Score override not found" }, 404);
    }
    return c.json({ deleted: true });
  });

  app.get("/api/settings", async (c) => {
    const settings: PublicSettings =
      await deps.userStateStore.getPublicSettings();
    return c.json(settings);
  });

  app.put("/api/settings", async (c) => {
    const parsed = await parseJsonBody(c, UpdateSettingsBodySchema);
    if (!parsed.ok) {
      return parsed.response;
    }
    if (deps.allowArtificialAnalysisKey === false && parsed.data.aaApiKey !== undefined) {
      return c.json({ error: "Artificial Analysis API keys are unavailable in this workbench" }, 400);
    }

    const { settings, aaApiKeyChanged } =
      await deps.userStateStore.updateSettingsWithChange(parsed.data);

    if (aaApiKeyChanged) {
      void deps.syncEngine.syncSource("artificial_analysis");
    }

    return c.json(settings);
  });

  app.all("/api/*", (c) => {
    return c.json({ error: "Not found" }, 404);
  });

  return app;
}
