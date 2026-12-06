# Model Compare GUI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local, live-synced LLM Model Comparison GUI (`model_compare_gui`) that fetches up-to-date models and benchmark scores from free public sources on startup, unifies entities into a searchable catalog, and lets the user stage models into comparison pools with a categorized matrix and multi-chart visualizations.

**Architecture:** Unified TypeScript `pnpm` monorepo (`packages/shared`, `apps/server`, `apps/web`) running on Node 22. The Hono backend concurrently fetches OpenRouter, Models.dev, Epoch AI, LiveBench, Hugging Face Open LLM Leaderboard, and optional Artificial Analysis into an in-memory `SessionCatalog`, persists only user state (`pools`, `pinnedHfModels`, `customModels`, `scoreOverrides`, `settings`) in `.data/user-state.json`, and serves a dark-first React + Tailwind + ECharts Split Workbench UI.

**Tech Stack:** Node.js `v22.23.5`, `pnpm 12.26.0`, TypeScript, Zod, Hono, `fflate`, `csv-parse`, React 19, Vite, Tailwind CSS, `echarts`, `lucide-react`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-06-model-compare-gui-design.md`

## Global Constraints

- Zero-signup out-of-the-box utility using keyless feeds (`OpenRouter`, `Models.dev`, `Epoch AI`, `LiveBench`, `Hugging Face Open LLM Leaderboard`), with optional free `Artificial Analysis` `x-api-key` support.
- Session-live fetch on startup (`SessionCatalog` in memory, no bundled fallback benchmark snapshot); only user state persists in `.data/user-state.json` via atomic temp-file rename.
- Per-source sync isolation (15s–20s timeout per connector) so one failed/rate-limited feed never blocks others.
- Missing benchmark scores must render explicitly as `N/A` (never zero-filled, interpolated, or silently averaged); distinct reasoning-effort variants (`low`, `medium`, `high`, `xhigh`, `thinking`, `non-thinking`) stay separate while inheriting missing catalog specs from `familyId`.
- Multi-host pricing collapses to one canonical row excluding `$0` / `:free` tiers (`User Override > Official First-Party > OpenRouter paid > Models.dev median paid > Artificial Analysis fallback`).
- Optional `Artificial Analysis` API key stays server-side in `.data/user-state.json`, masked in HTTP responses, and sent only to `artificialanalysis.ai`.
- Visible attribution links for `Epoch AI` (CC-BY), `LiveBench` (CC-BY-4.0), and `Artificial Analysis` in tooltips and the Sources drawer.

## Review Focus

1. **Unbounded normalization collapse & `$0` log-scatter crash** — When all synced models share the same numeric value (`min === max`) for an unbounded metric, catalog-wide normalization must return `100` (not `NaN`), and log-scale Price-vs-Score scatter plots must filter out `$0` entries with a visible notice rather than plotting `-Infinity`. *(Pinned to Task 5 `normalization.test.ts` and Task 11 `ChartsPanel.test.tsx`.)*
2. **Variant family-inheritance vs standalone scored base models** — When scored variants (`o3 (high)`, `o3 (low)`) exist alongside an un-varied `openai/o3` catalog model, specs (`pricing`, `context_length`, `isOpenWeights`) must flow to both variants while hiding the score-less base entry; if the un-varied base model has direct benchmark scores, it must stay visible. *(Pinned to Task 5 `entityResolver.test.ts`.)*
3. **Partial connector failure & mid-session retry preservation** — If Epoch AI or LiveBench returns an HTTP 500, timeout, or HTML error page while OpenRouter/Models.dev succeed, the sync engine must mark only the failed source `error`, serve ready models from healthy sources, and preserve healthy sources during single-source retries. *(Pinned to Task 6 `syncEngine.test.ts`.)*
4. **Concurrent JSON state writes & AA key redaction** — Parallel updates to `.data/user-state.json` must serialize through a write queue without corrupting JSON, and `GET /api/settings` must expose only `aaApiKeyMasked` + `hasAaApiKey` without echoing the raw key. *(Pinned to Task 2 `userStateStore.test.ts` and Task 7 `routes.test.ts`.)*
5. **Unavailable saved-pool members & pinned HF hydration** — When a saved pool references an on-demand HF model or an AA-only model while that source is offline or unkeyed, saved IDs must remain preserved on re-save and render an explicit `"Unavailable (source offline / missing key)"` placeholder in the Pool Tray and Matrix. *(Pinned to Task 7 `routes.test.ts` and Task 9 `PoolTray.test.tsx`.)*

---

### Task 1: Workspace Scaffold & Shared Domain Contracts (`packages/shared`)

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `.gitignore`
- Create: `packages/shared/package.json`
- Create: `packages/shared/tsconfig.json`
- Create: `packages/shared/src/schemas.ts`
- Create: `packages/shared/src/metrics.ts`
- Create: `packages/shared/src/index.ts`
- Test: `packages/shared/src/schemas.test.ts`

**Interfaces:**
- Consumes: None
- Produces: Zod schemas and TypeScript types in `@model-compare/shared`: `MetricCategorySchema`, `MetricUnitSchema`, `MetricDefinitionSchema`, `ScoreObservationSchema`, `MetricCellSchema`, `CanonicalModelSchema`, `SyncSourceIdSchema`, `SyncSourceStatusSchema`, `PoolPresetSchema`, `PinnedHfModelSchema`, `CustomModelSchema`, `ScoreOverrideSchema`, `AppSettingsSchema`, `PublicSettingsSchema`, `UserStateSchema`, `CatalogResponseSchema`, plus `computeModelAverageNormalized(model: CanonicalModel, metrics: MetricDefinition[]): { value: number | null; covered: number; total: number }`

- [ ] **Step 1: Initialize git & workspace scaffold files**

Create root `pnpm-workspace.yaml` (`packages/*`, `apps/*`), `tsconfig.base.json` (`strict: true`, `target: "ES2023"`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`), `.gitignore` (`node_modules`, `dist`, `.data`, `.vite`, `*.tsbuildinfo`), root `package.json` with scripts (`dev`, `build`, `start`, `test`, `typecheck`), and `packages/shared/{package.json,tsconfig.json}`. Run `git init` and `pnpm install` after adding `zod` and `vitest` devDependency.

- [ ] **Step 2: Write failing schema validation test**

```ts
// packages/shared/src/schemas.test.ts
import { describe, expect, it } from "vitest";
import { CanonicalModelSchema, UserStateSchema, SyncSourceStatusSchema } from "./schemas.js";
import { computeModelAverageNormalized } from "./metrics.js";

describe("shared domain schemas", () => {
  it("validates a canonical model with observations and defaults empty user state", () => {
    const model = CanonicalModelSchema.parse({
      id: "anthropic/claude-4-5-sonnet::default",
      familyId: "anthropic/claude-4-5-sonnet",
      name: "Claude 4.5 Sonnet",
      creator: "Anthropic",
      variant: null,
      isOpenWeights: false,
      isCustom: false,
      contextLength: 200000,
      maxOutputTokens: 16384,
      releaseDate: "2025-10-01",
      modalities: ["text", "image"],
      metrics: {
        swe_bench_verified: {
          value: 72.4,
          normalized: 72.4,
          isInherited: false,
          isOverridden: false,
          observations: [{ source: "epoch_ai", rawValue: 72.4, unit: "%", evaluatedAt: "2025-10-02", sourceUrl: "https://epoch.ai", isUserOverride: false }]
        }
      }
    });
    expect(model.familyId).toBe("anthropic/claude-4-5-sonnet");
    const emptyState = UserStateSchema.parse({});
    expect(emptyState.pools).toEqual([]);
    expect(emptyState.settings.theme).toBe("dark");
    expect(SyncSourceStatusSchema.parse({ id: "openrouter", label: "OpenRouter", state: "pending", modelCount: 0, benchmarkCount: 0, attributionUrl: "https://openrouter.ai" }).state).toBe("pending");
  });

  it("averages only available capability benchmarks and reports coverage counts", () => {
    const metrics = [
      { key: "swe_bench_verified", label: "SWE-bench", category: "coding" as const, unit: "%" as const, higherIsBetter: true, scaleMax: 100 },
      { key: "gpqa_diamond", label: "GPQA", category: "reasoning" as const, unit: "%" as const, higherIsBetter: true, scaleMax: 100 },
      { key: "input_price_per_1m", label: "Input $", category: "ops" as const, unit: "usd_per_1m" as const, higherIsBetter: false, scaleMax: null }
    ];
    const model = CanonicalModelSchema.parse({
      id: "m1", familyId: "m1", name: "M1", creator: "Acme", variant: null, isOpenWeights: false, isCustom: false,
      metrics: {
        swe_bench_verified: { value: 80, normalized: 80, isInherited: false, isOverridden: false, observations: [] },
        input_price_per_1m: { value: 5, normalized: 90, isInherited: false, isOverridden: false, observations: [] }
      }
    });
    expect(computeModelAverageNormalized(model, metrics)).toEqual({ value: 80, covered: 1, total: 2 });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @model-compare/shared test`
Expected: FAIL because `./schemas.js` does not exist yet.

- [ ] **Step 4: Implement `packages/shared/src/schemas.ts`, `packages/shared/src/metrics.ts`, and `packages/shared/src/index.ts`**

Define all domain Zod schemas matching the spec:
- `MetricCategorySchema`: `"coding" | "reasoning" | "math" | "general" | "ops"`
- `MetricUnitSchema`: `"%" | "index" | "elo" | "usd_per_1m" | "tokens" | "tok_per_s" | "seconds"`
- `MetricDefinitionSchema`: `{ key, label, category, unit, higherIsBetter, scaleMax: number | null, description? }`
- `SyncSourceIdSchema`: `"openrouter" | "models_dev" | "epoch_ai" | "livebench" | "huggingface" | "artificial_analysis" | "user_custom"`
- `ScoreObservationSchema`, `MetricCellSchema` (includes `priceRange?: { min: number; max: number }` for multi-host tooltip), `CanonicalModelSchema`, `SyncSourceStatusSchema`, `PoolPresetSchema`, `PinnedHfModelSchema`, `CustomModelSchema`, `ScoreOverrideSchema`, `AppSettingsSchema` (`theme` defaults `"dark"`, `defaultShowSparse` defaults `false`, `aaApiKey?: string`), `PublicSettingsSchema` (replaces `aaApiKey` with `hasAaApiKey: boolean` + `aaApiKeyMasked: string | null`), `UserStateSchema` (default empty arrays & default settings), and `CatalogResponseSchema` (`models`, `metrics`, `syncSources`).
- In `metrics.ts`, export `computeModelAverageNormalized(model, metrics)` filtering `category !== "ops"` metrics and averaging `cell.normalized` across covered entries (`value: null` if `covered === 0`).

- [ ] **Step 5: Run test to verify it passes and commit**

Run: `pnpm --filter @model-compare/shared test`
Expected: PASS

```bash
git add package.json pnpm-workspace.yaml tsconfig.base.json .gitignore packages/shared
git commit -m "feat: scaffold workspace and shared domain schemas"
```

---

### Task 2: Atomic User State Store (`apps/server`)

**Files:**
- Create: `apps/server/package.json`
- Create: `apps/server/tsconfig.json`
- Create: `apps/server/src/state/userStateStore.ts`
- Test: `apps/server/src/state/userStateStore.test.ts`

**Interfaces:**
- Consumes: `UserStateSchema`, `PoolPresetSchema`, `CustomModelSchema`, `ScoreOverrideSchema`, `PublicSettingsSchema` from `@model-compare/shared`
- Produces: `createUserStateStore(filePath: string): UserStateStore` with methods `read(): Promise<UserState>`, `getPublicSettings(): Promise<PublicSettings>`, `updateSettings(patch: Partial<AppSettings>): Promise<PublicSettings>`, `createPool(input)`, `updatePool(id, patch)`, `deletePool(id)`, `upsertCustomModel(input)`, `deleteCustomModel(id)`, `upsertScoreOverride(input)`, `deleteScoreOverride(modelId, metricKey)`, `pinHfModels(refs: PinnedHfModel[])`

- [ ] **Step 1: Setup `apps/server` package & write failing unit tests (including Review Focus #4)**

Create `apps/server/package.json` (deps: `@model-compare/shared`, `hono`, `@hono/node-server`, `fflate`, `csv-parse`, `zod`; devDeps: `tsx`, `vitest`, `@types/node`) and write `userStateStore.test.ts`:
```ts
// apps/server/src/state/userStateStore.test.ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createUserStateStore } from "./userStateStore.js";

describe("UserStateStore", () => {
  const dirs: string[] = [];
  afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

  it("serializes concurrent writes atomically and masks aaApiKey", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-state-"));
    dirs.push(dir);
    const store = createUserStateStore(join(dir, "user-state.json"));

    await Promise.all([
      store.createPool({ name: "Coding", modelIds: ["m1", "m2"], baselineModelId: "m1", isActive: true }),
      store.updateSettings({ aaApiKey: "aa_secret_12345678", theme: "light" }),
      store.upsertScoreOverride({ modelId: "hf/deep-model", metricKey: "gpqa_diamond", value: 64.2, note: "paper" })
    ]);

    const state = await store.read();
    expect(state.pools).toHaveLength(1);
    expect(state.scoreOverrides).toHaveLength(1);
    const pub = await store.getPublicSettings();
    expect(pub.hasAaApiKey).toBe(true);
    expect(pub.aaApiKeyMasked).toBe("aa_s...5678");
    expect((pub as Record<string, unknown>).aaApiKey).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @model-compare/server test -- userStateStore`
Expected: FAIL with missing `userStateStore.js`.

- [ ] **Step 3: Implement `createUserStateStore(filePath)` in `apps/server/src/state/userStateStore.ts`**

Use an internal promise mutex (`writeQueue`) so all mutations read the latest file (returning `UserStateSchema.parse({})` on `ENOENT`), apply the update, validate with `UserStateSchema`, write to `${filePath}.${process.pid}.${Date.now()}.tmp`, and `rename()` into `filePath` (creating parent dirs recursively). Mask `aaApiKey` in `getPublicSettings()` by keeping at most the first 4 and last 4 characters (`****` if shorter than 10 chars).

- [ ] **Step 4: Run test to verify it passes and commit**

Run: `pnpm --filter @model-compare/server test -- userStateStore`
Expected: PASS

```bash
git add apps/server
git commit -m "feat: add atomic JSON user state store with key masking"
```

---

### Task 3: Catalog & Pricing Upstream Connectors (`OpenRouter`, `Models.dev`, `Artificial Analysis`)

**Files:**
- Create: `apps/server/src/connectors/types.ts`
- Create: `apps/server/src/connectors/openrouter.ts`
- Create: `apps/server/src/connectors/modelsDev.ts`
- Create: `apps/server/src/connectors/artificialAnalysis.ts`
- Test: `apps/server/src/connectors/catalogConnectors.test.ts`

**Interfaces:**
- Consumes: `SyncSourceId`, `ScoreObservation` from `@model-compare/shared`
- Produces: `RawModelRecord` interface (`source`, `sourceModelId`, `rawName`, `creator`, `releaseDate?`, `isOpenWeights?`, `contextLength?`, `maxOutputTokens?`, `modalities?`, `pricing?: { inputPer1M: number; outputPer1M: number; hostId?: string; isFirstParty?: boolean }`, `scores: Array<{ metricKey: string; value: number; unit: MetricUnit; evaluatedAt?: string; sourceUrl: string }>`) and `fetchOpenRouter()`, `parseOpenRouterPayload()`, `fetchModelsDev()`, `parseModelsDevPayload()`, `fetchArtificialAnalysis(apiKey: string)`, `parseArtificialAnalysisPayload()`

- [ ] **Step 1: Write failing unit tests for OpenRouter, Models.dev, and Artificial Analysis parsers**

```ts
// apps/server/src/connectors/catalogConnectors.test.ts
import { describe, expect, it } from "vitest";
import { parseOpenRouterPayload } from "./openrouter.js";
import { parseModelsDevPayload } from "./modelsDev.js";
import { parseArtificialAnalysisPayload } from "./artificialAnalysis.js";

describe("catalog connectors", () => {
  it("normalizes OpenRouter per-token strings to USD/1M and flags :free routes", () => {
    const records = parseOpenRouterPayload({
      data: [
        { id: "openai/gpt-5", name: "GPT-5", created: 1754000000, context_length: 400000, pricing: { prompt: "0.00000125", completion: "0.00001" }, top_provider: { max_completion_tokens: 128000 }, architecture: { input_modalities: ["text", "image"] } },
        { id: "qwen/qwen-3-coder:free", name: "Qwen 3 Coder (free)", created: 1754000000, context_length: 128000, pricing: { prompt: "0", completion: "0" } }
      ]
    });
    expect(records[0].pricing?.inputPer1M).toBeCloseTo(1.25);
    expect(records[0].pricing?.outputPer1M).toBeCloseTo(10);
    expect(records[1].pricing).toBeUndefined(); // $0/:free routes excluded from canonical paid pricing
  });

  it("extracts Models.dev first-party vs gateway hosts and cost units accurately", () => {
    const records = parseModelsDevPayload({
      anthropic: { name: "Anthropic", models: { "claude-sonnet-4-5": { name: "Claude 4.5 Sonnet", release_date: "2025-09-29", cost: { input: 3, output: 15 }, limit: { context: 200000, output: 64000 } } } },
      groq: { name: "Groq", models: { "llama-4-scout": { name: "Llama 4 Scout", cost: { input: 0.11, output: 0.34 }, limit: { context: 131072, output: 8192 } } } }
    });
    expect(records.find((r) => r.rawName === "Claude 4.5 Sonnet")?.pricing?.isFirstParty).toBe(true);
    expect(records.find((r) => r.rawName === "Llama 4 Scout")?.pricing?.isFirstParty).toBe(false);
  });

  it("parses Artificial Analysis free-tier indexes, speed, TTFT, and fallback pricing", () => {
    const records = parseArtificialAnalysisPayload({
      data: [{
        id: "aa-1", name: "Claude 4.5 Sonnet (Thinking)", slug: "claude-4-5-sonnet-thinking",
        model_creator: { name: "Anthropic", slug: "anthropic" },
        evaluations: { artificial_analysis_intelligence_index: 68.5, artificial_analysis_coding_index: 71.2, artificial_analysis_math_index: 66.0 },
        pricing: { price_1m_input_tokens: 3, price_1m_output_tokens: 15 },
        median_output_tokens_per_second: 74.2,
        median_time_to_first_token_seconds: 1.45
      }]
    });
    expect(records[0].scores.map((s) => s.metricKey)).toContain("aa_intelligence_index");
    expect(records[0].scores.find((s) => s.metricKey === "output_speed_tps")?.value).toBe(74.2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @model-compare/server test -- catalogConnectors`
Expected: FAIL with missing module errors.

- [ ] **Step 3: Inspect live `models.dev/api.json` cost units & implement the three connectors**

Verify live `https://models.dev/api.json` JSON key names and cost scale (per-1M vs per-token) via Node `fetch` / `curl` once during implementation so `parseModelsDevPayload` handles exact live field names (`cost.input`/`cost.output` vs `cost.prompt`/`cost.completion`). Implement shared `fetchWithTimeout(url, options, timeoutMs = 15000)` in `connectors/types.ts`, plus `openrouter.ts`, `modelsDev.ts`, and `artificialAnalysis.ts` (`x-api-key` header only to `https://artificialanalysis.ai/api/v2/language/models/free`).

- [ ] **Step 4: Run tests to verify pass and commit**

Run: `pnpm --filter @model-compare/server test -- catalogConnectors`
Expected: PASS

```bash
git add apps/server/src/connectors
git commit -m "feat: add OpenRouter, Models.dev, and Artificial Analysis connectors"
```

---

### Task 4: Benchmark Upstream Connectors (`Epoch AI`, `LiveBench`, `Hugging Face`)

**Files:**
- Create: `apps/server/src/connectors/epochAi.ts`
- Create: `apps/server/src/connectors/liveBench.ts`
- Create: `apps/server/src/connectors/huggingFace.ts`
- Create: `apps/server/src/connectors/fixtures/` (captured slim sample fixtures from live payloads)
- Test: `apps/server/src/connectors/benchmarkConnectors.test.ts`

**Interfaces:**
- Consumes: `RawModelRecord` from `apps/server/src/connectors/types.ts`
- Produces: `fetchEpochAi(): Promise<RawModelRecord[]>`, `parseEpochAiZipOrCsv(...)`, `fetchLiveBench(): Promise<RawModelRecord[]>`, `parseLiveBenchPayload(...)`, `fetchHuggingFaceTopSlice(limit?: number): Promise<RawModelRecord[]>`, `fetchHuggingFaceByIds(hfIds: string[]): Promise<RawModelRecord[]>`, `searchHuggingFace(query: string): Promise<RawModelRecord[]>`

- [ ] **Step 1: Probe live upstream URLs and capture minimal real fixtures**

Per Spec Section 6, fetch `https://epoch.ai/benchmarks/use-this-data` and `https://livebench.ai` (plus `livebench/livebench.github.io` assets) and `https://datasets-server.huggingface.co/first-rows?dataset=open-llm-leaderboard/contents&config=default&split=train` to lock down exact live download URLs and CSV/JSON column headers; save 5–10 row anonymized/slimmed fixtures in `apps/server/src/connectors/fixtures/`.

- [ ] **Step 2: Write failing unit tests backed by the captured fixtures**

Test `parseEpochAiZipOrCsv` (extracting multiple benchmarks e.g. `SWE-bench Verified`, `GPQA Diamond`, `FrontierMath` + run dates + CC-BY link), `parseLiveBenchPayload` (extracting `Global`, `Reasoning`, `Coding`, `Math`, `Data Analysis`, `Language`, `Instruction Following` + preserving thinking/effort suffixes in `rawName`), and `parseHuggingFaceRows` (extracting `MMLU-Pro`, `GPQA`, `MATH Lvl 5`, `IFEval`, `BBH`, `MuSR`, `Average`, `Params (B)`, `#Params`, `Type`/open-weights, and `fullname` HF ID). Also assert `searchHuggingFace` and `fetchHuggingFaceByIds` issue the expected `/search` and `/filter` query parameters against a mocked `fetch`.

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @model-compare/server test -- benchmarkConnectors`
Expected: FAIL with missing connector modules.

- [ ] **Step 4: Implement `epochAi.ts`, `liveBench.ts`, and `huggingFace.ts`**

- `epochAi.ts`: Download benchmark ZIP/CSVs (discovering current ZIP/CSV link or fetching canonical data URL), unzip with `fflate.unzipSync`, parse with `csv-parse/sync`, emit canonical metric keys and ISO `evaluatedAt` dates.
- `liveBench.ts`: Fetch live scoreboard CSV/JSON from the verified LiveBench asset path and map category percentages (`0–100`).
- `huggingFace.ts`: Fetch 3 paginated chunks (`offset=0, 100, 200`, `length=100`, ordered by official/available status or top rank) on startup, implement `fetchHuggingFaceByIds` for `pinnedHfModels` re-hydration, and `searchHuggingFace` for on-demand lookup.

- [ ] **Step 5: Run tests to verify pass and commit**

Run: `pnpm --filter @model-compare/server test -- benchmarkConnectors`
Expected: PASS

```bash
git add apps/server/src/connectors
git commit -m "feat: add Epoch AI, LiveBench, and Hugging Face benchmark connectors"
```

---

### Task 5: Canonical Entity Resolver, Variant Inheritance & Metric Normalizer

**Files:**
- Create: `apps/server/src/domain/metricRegistry.ts`
- Create: `apps/server/src/domain/entityResolver.ts`
- Create: `apps/server/src/domain/normalization.ts`
- Test: `apps/server/src/domain/entityResolver.test.ts`
- Test: `apps/server/src/domain/normalization.test.ts`

**Interfaces:**
- Consumes: `RawModelRecord` from Task 3/4, `CanonicalModel`, `MetricDefinition`, `CustomModel`, `ScoreOverride` from `@model-compare/shared`
- Produces: `METRIC_REGISTRY: Record<string, MetricDefinition>`, `resolveCatalog(records: RawModelRecord[], customModels: CustomModel[], scoreOverrides: ScoreOverride[]): { models: CanonicalModel[]; metrics: MetricDefinition[] }`, `normalizeCatalogMetrics(models: CanonicalModel[], metrics: MetricDefinition[]): CanonicalModel[]`

- [ ] **Step 1: Write failing tests for entity matching, variant inheritance, pricing precedence, and normalization (Review Focus #1 & #2)**

```ts
// apps/server/src/domain/entityResolver.test.ts
import { describe, expect, it } from "vitest";
import { resolveCatalog } from "./entityResolver.js";

describe("resolveCatalog", () => {
  it("merges matching models across OpenRouter, LiveBench, and Epoch AI", () => {
    const { models } = resolveCatalog([
      { source: "openrouter", sourceModelId: "anthropic/claude-sonnet-4-5", rawName: "Claude 4.5 Sonnet", creator: "Anthropic", contextLength: 200000, pricing: { inputPer1M: 3, outputPer1M: 15 }, scores: [] },
      { source: "epoch_ai", sourceModelId: "claude-sonnet-4-5", rawName: "Claude 4.5 Sonnet", creator: "Anthropic", scores: [{ metricKey: "swe_bench_verified", value: 72.4, unit: "%", sourceUrl: "https://epoch.ai" }] },
      { source: "livebench", sourceModelId: "claude-4.5-sonnet", rawName: "Claude 4.5 Sonnet", creator: "Anthropic", scores: [{ metricKey: "livebench_coding", value: 68.1, unit: "%", sourceUrl: "https://livebench.ai" }] }
    ], [], []);
    expect(models).toHaveLength(1);
    expect(models[0].metrics.swe_bench_verified.value).toBe(72.4);
    expect(models[0].metrics.livebench_coding.value).toBe(68.1);
  });

  it("inherits family specs to scored effort variants and hides score-less base models", () => {
    const { models } = resolveCatalog([
      { source: "openrouter", sourceModelId: "openai/o3", rawName: "o3", creator: "OpenAI", contextLength: 200000, pricing: { inputPer1M: 10, outputPer1M: 40 }, scores: [] },
      { source: "epoch_ai", sourceModelId: "o3-high", rawName: "o3 (high)", creator: "OpenAI", scores: [{ metricKey: "gpqa_diamond", value: 87.7, unit: "%", sourceUrl: "https://epoch.ai" }] },
      { source: "epoch_ai", sourceModelId: "o3-low", rawName: "o3 (low)", creator: "OpenAI", scores: [{ metricKey: "gpqa_diamond", value: 78.2, unit: "%", sourceUrl: "https://epoch.ai" }] }
    ], [], []);
    expect(models.map((m) => m.variant).sort()).toEqual(["high", "low"]);
    expect(models[0].contextLength).toBe(200000);
    expect(models[0].metrics.input_price_per_1m.isInherited).toBe(true);
  });

  it("keeps un-varied base model visible if it has standalone benchmark scores and applies pricing/override precedence", () => {
    const { models } = resolveCatalog([
      { source: "models_dev", sourceModelId: "llama-4", rawName: "Llama 4", creator: "Meta", pricing: { inputPer1M: 0.4, outputPer1M: 1.2, isFirstParty: false }, scores: [] },
      { source: "models_dev", sourceModelId: "llama-4-fast", rawName: "Llama 4", creator: "Meta", pricing: { inputPer1M: 0.8, outputPer1M: 2.0, isFirstParty: false }, scores: [] },
      { source: "openrouter", sourceModelId: "meta-llama/llama-4", rawName: "Llama 4", creator: "Meta", pricing: { inputPer1M: 0.5, outputPer1M: 1.5 }, scores: [] },
      { source: "artificial_analysis", sourceModelId: "llama-4", rawName: "Llama 4", creator: "Meta", pricing: { inputPer1M: 0.9, outputPer1M: 2.5 }, scores: [{ metricKey: "gpqa_diamond", value: 65, unit: "%", sourceUrl: "https://artificialanalysis.ai" }] }
    ], [], [{ modelId: "meta-llama/llama-4::default", metricKey: "gpqa_diamond", value: 70, updatedAt: "2026-12-06T00:00:00Z" }]);
    expect(models[0].metrics.input_price_per_1m.value).toBe(0.5);
    expect(models[0].metrics.input_price_per_1m.priceRange).toEqual({ min: 0.4, max: 0.8 });
    expect(models[0].metrics.gpqa_diamond.value).toBe(70);
    expect(models[0].metrics.gpqa_diamond.isOverridden).toBe(true);
  });
});

// apps/server/src/domain/normalization.test.ts
import { describe, expect, it } from "vitest";
import { normalizeCatalogMetrics } from "./normalization.js";

describe("normalizeCatalogMetrics", () => {
  it("scales bounded % directly, inverts lowerIsBetter, and avoids NaN when min === max", () => {
    const metrics = [
      { key: "gpqa_diamond", label: "GPQA", category: "reasoning", unit: "%", higherIsBetter: true, scaleMax: 100 },
      { key: "input_price_per_1m", label: "Input $", category: "ops", unit: "usd_per_1m", higherIsBetter: false, scaleMax: null },
      { key: "output_speed_tps", label: "Speed", category: "ops", unit: "tok_per_s", higherIsBetter: true, scaleMax: null }
    ] as const;
    const normalized = normalizeCatalogMetrics([
      { id: "cheap", familyId: "cheap", name: "Cheap", creator: "A", variant: null, isOpenWeights: true, isCustom: false, metrics: { gpqa_diamond: { value: 60, normalized: null, isInherited: false, isOverridden: false, observations: [] }, input_price_per_1m: { value: 1, normalized: null, isInherited: false, isOverridden: false, observations: [] }, output_speed_tps: { value: 120, normalized: null, isInherited: false, isOverridden: false, observations: [] } } },
      { id: "pricey", familyId: "pricey", name: "Pricey", creator: "B", variant: null, isOpenWeights: false, isCustom: false, metrics: { input_price_per_1m: { value: 11, normalized: null, isInherited: false, isOverridden: false, observations: [] } } }
    ], [...metrics]);
    expect(normalized[0].metrics.gpqa_diamond.normalized).toBe(60);
    expect(normalized[0].metrics.input_price_per_1m.normalized).toBe(100);
    expect(normalized[1].metrics.input_price_per_1m.normalized).toBe(0);
    expect(normalized[0].metrics.output_speed_tps.normalized).toBe(100);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @model-compare/server test -- domain`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `metricRegistry.ts`, `entityResolver.ts`, and `normalization.ts`**

- `metricRegistry.ts`: Pre-register canonical definitions for known benchmarks (`swe_bench_verified`, `gpqa_diamond`, `frontier_math`, `aime_2025`, `humanitys_last_exam`, `livebench_global`, `livebench_coding`, `livebench_reasoning`, `livebench_math`, `livebench_data`, `livebench_language`, `livebench_if`, `mmlu_pro`, `ifeval`, `math_lvl_5`, `bbh`, `musr`, `aa_intelligence_index`, `aa_coding_index`, `aa_math_index`, `input_price_per_1m`, `output_price_per_1m`, `blended_price_per_1m`, `context_length`, `max_output_tokens`, `output_speed_tps`, `ttft_seconds`) plus dynamic registration for any newly appearing Epoch/LiveBench benchmarks (`%`, `higherIsBetter: true`).
- `entityResolver.ts`: Canonical key parser (`stripProviderPrefix`, `extractVariantTag`, `normalizeSlug`, curated alias table), multi-host pricing aggregator (calculating median paid host + `priceRange`), family-to-variant spec inheritance, score-less base pruning, benchmark precedence sorter, and `customModels`/`scoreOverrides` overlay.
- `normalization.ts`: Catalog-wide min-max scaling (`span === 0 ? 100 : ...`), `blended_price_per_1m` derivation (`0.75 * input + 0.25 * output` when both exist), and coverage counter.

- [ ] **Step 4: Run tests to verify pass and commit**

Run: `pnpm --filter @model-compare/server test -- domain`
Expected: PASS

```bash
git add apps/server/src/domain
git commit -m "feat: add canonical entity resolver, variant inheritance, and catalog normalization"
```

---

### Task 6: Session Catalog & Parallel Sync Engine

**Files:**
- Create: `apps/server/src/sync/sessionCatalog.ts`
- Create: `apps/server/src/sync/syncEngine.ts`
- Test: `apps/server/src/sync/syncEngine.test.ts`

**Interfaces:**
- Consumes: Task 2 (`UserStateStore`), Task 3 & 4 connectors, Task 5 (`resolveCatalog`, `normalizeCatalogMetrics`)
- Produces: `createSyncEngine(deps): SyncEngine` with `syncAll(): Promise<void>`, `syncSource(sourceId: SyncSourceId): Promise<void>`, `importHfRecords(records: RawModelRecord[]): Promise<CanonicalModel[]>`, `getStatus(): SyncSourceStatus[]`, `getMergedCatalog(): Promise<CatalogResponse>`

- [ ] **Step 1: Write failing tests for partial failure isolation & single-source retry (Review Focus #3)**

```ts
// apps/server/src/sync/syncEngine.test.ts
import { describe, expect, it, vi } from "vitest";
import { createSyncEngine } from "./syncEngine.js";

describe("SyncEngine", () => {
  it("isolates connector failures and preserves healthy sources across single-source retry", async () => {
    const fetchEpochAi = vi.fn().mockRejectedValueOnce(new Error("HTTP 500")).mockResolvedValueOnce([{ source: "epoch_ai", sourceModelId: "gpt-5", rawName: "GPT-5", creator: "OpenAI", scores: [] }]);
    const fetchOpenRouter = vi.fn().mockResolvedValue([{ source: "openrouter", sourceModelId: "openai/gpt-5", rawName: "GPT-5", creator: "OpenAI", scores: [] }]);
    const engine = createSyncEngine({
      connectors: { openrouter: fetchOpenRouter, models_dev: async () => [], epoch_ai: fetchEpochAi, livebench: async () => [], huggingface: async () => [], artificial_analysis: async () => [] },
      fetchPinnedHf: vi.fn().mockResolvedValue([]),
      userStateStore: { read: async () => ({ pools: [], pinnedHfModels: [{ modelId: "hf/deep", hfRepoId: "org/deep", lastReferencedAt: "2026-12-06" }], customModels: [], scoreOverrides: [], settings: { theme: "dark", defaultShowSparse: false } }) } as never
    });

    await engine.syncAll();
    expect(engine.getStatus().find((s) => s.id === "epoch_ai")?.state).toBe("error");
    expect(engine.getStatus().find((s) => s.id === "openrouter")?.state).toBe("ready");
    expect((await engine.getMergedCatalog()).models).toHaveLength(1);

    await engine.syncSource("epoch_ai");
    expect(engine.getStatus().find((s) => s.id === "epoch_ai")?.state).toBe("ready");
    expect(fetchOpenRouter).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @model-compare/server test -- syncEngine`
Expected: FAIL with missing `syncEngine.js`.

- [ ] **Step 3: Implement `sessionCatalog.ts` and `syncEngine.ts`**

`sessionCatalog.ts` stores `rawBySource: Map<SyncSourceId, RawModelRecord[]>`, `importedHfRecords: RawModelRecord[]`, and `sourceStatuses: Map<SyncSourceId, SyncSourceStatus>`. Recomputes `resolveCatalog` + `normalizeCatalogMetrics` on demand when `getMergedCatalog()` merges current `userState` (`customModels`, `scoreOverrides`), keeping upstream data strictly in memory.

- [ ] **Step 4: Run test to verify it passes and commit**

Run: `pnpm --filter @model-compare/server test -- syncEngine`
Expected: PASS

```bash
git add apps/server/src/sync
git commit -m "feat: add parallel session sync engine with failure isolation"
```

---

### Task 7: Hono REST API Server & Static Serving

**Files:**
- Create: `apps/server/src/app.ts`
- Create: `apps/server/src/index.ts`
- Test: `apps/server/src/routes.test.ts`

**Interfaces:**
- Consumes: `UserStateStore` (Task 2), `SyncEngine` (Task 6), `searchHuggingFace` (Task 4), shared Zod schemas (Task 1)
- Produces: `createApp(deps): Hono` exposing all routes in Spec Section 5.6, and runnable server entrypoint `apps/server/src/index.ts`

- [ ] **Step 1: Write failing API route tests (including Review Focus #4 & #5)**

Test via `app.request(...)` (no real sockets needed):
- `GET /api/sync/status` & `POST /api/sync` (all or single `{ sourceId }`)
- `GET /api/models` returns merged `CatalogResponse`
- `GET /api/hf-search?q=qwen` (pure lookup) & `POST /api/hf-import` (adds selected HF record into `sessionCatalog`)
- `POST /api/pools`, `PATCH /api/pools/:id`, `DELETE /api/pools/:id` — verify saving a pool referencing an `hf-imported` model records it in `pinnedHfModels`, and saving a pool containing an unresolved/offline model ID preserves the ID untouched!
- `POST /api/custom-models`, `DELETE /api/custom-models/:id`
- `PUT /api/score-overrides`, `DELETE /api/score-overrides` — verify patching a deeper HF model also records it in `pinnedHfModels`
- `GET /api/settings` & `PUT /api/settings` — verify `aaApiKey` is never returned in plaintext and triggers `syncSource("artificial_analysis")` when changed.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @model-compare/server test -- routes`
Expected: FAIL with missing `app.js`.

- [ ] **Step 3: Implement `apps/server/src/app.ts` and `apps/server/src/index.ts`**

Validate request payloads using `@model-compare/shared` Zod schemas (`400` JSON errors on invalid input). In `index.ts`, trigger non-blocking `void syncEngine.syncAll()`, serve built static files from `../web/dist` when present (`serveStatic` fallback to `index.html`), and listen on `process.env.PORT ?? 3001`.

- [ ] **Step 4: Run test to verify it passes and commit**

Run: `pnpm --filter @model-compare/server test -- routes`
Expected: PASS

```bash
git add apps/server/src/app.ts apps/server/src/index.ts apps/server/src/routes.test.ts
git commit -m "feat: add Hono REST API routes and server entrypoint"
```

---

### Task 8: Frontend Shell, Live Sync Status, Catalog Sidebar & HF Lookup (`apps/web`)

**Files:**
- Create: `apps/web/package.json`
- Create: `apps/web/tsconfig.json`
- Create: `apps/web/vite.config.ts`
- Create: `apps/web/vitest.config.ts`
- Create: `apps/web/index.html`
- Create: `apps/web/src/index.css`
- Create: `apps/web/src/lib/api.ts`
- Create: `apps/web/src/hooks/useWorkbenchState.ts`
- Create: `apps/web/src/components/HeaderBar.tsx`
- Create: `apps/web/src/components/CatalogSidebar.tsx`
- Test: `apps/web/src/components/CatalogSidebar.test.tsx`

**Interfaces:**
- Consumes: Backend HTTP API (`/api/*`), `@model-compare/shared` types
- Produces: `api` client, `useWorkbenchState()` hook (manages sync polling, catalog, active pool + first-launch 4-flagship auto-seeding rule, presets, theme, custom models, overrides), `HeaderBar`, `CatalogSidebar`

- [ ] **Step 1: Scaffold `apps/web` (`React 19`, `Vite`, `Tailwind`, `echarts`, `lucide-react`, `@testing-library/react`, `jsdom`) & configure Vite `/api` proxy**

Proxy `/api` to `http://localhost:3001` in `vite.config.ts`. Configure dark-first obsidian palette (`#0B0F14` canvas, `#111820` surfaces, hairline borders, `font-variant-numeric: tabular-nums` utility class) and `.light` theme CSS variables in `index.css`.

- [ ] **Step 2: Write failing tests for CatalogSidebar filtering, HF lookup, and first-launch seeding**

```tsx
// apps/web/src/components/CatalogSidebar.test.tsx
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CatalogSidebar, pickDefaultFlagshipPool } from "./CatalogSidebar.js";

describe("CatalogSidebar", () => {
  it("filters by search/open-weights, toggles pool membership, and seeds up to 4 distinct flagship providers", () => {
    const models = [
      { id: "m1", familyId: "m1", name: "Claude 4.5", creator: "Anthropic", variant: null, isOpenWeights: false, isCustom: false, contextLength: 200000, releaseDate: "2025-10-01", metrics: { gpqa_diamond: { value: 80, normalized: 80, isInherited: false, isOverridden: false, observations: [] } } },
      { id: "m2", familyId: "m2", name: "Qwen 3 Coder", creator: "Qwen", variant: null, isOpenWeights: true, isCustom: false, contextLength: 128000, releaseDate: "2025-11-01", metrics: { swe_bench_verified: { value: 70, normalized: 70, isInherited: false, isOverridden: false, observations: [] } } }
    ];
    const onTogglePool = vi.fn();
    render(<CatalogSidebar models={models} poolIds={["m1"]} onTogglePool={onTogglePool} onSearchHf={vi.fn()} onImportHf={vi.fn()} onOpenCustomModal={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "Qwen" } });
    expect(screen.queryByText("Claude 4.5")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /\+ pool/i }));
    expect(onTogglePool).toHaveBeenCalledWith("m2");
    expect(pickDefaultFlagshipPool(models)).toEqual(["m2", "m1"]);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @model-compare/web test -- CatalogSidebar`
Expected: FAIL with missing modules.

- [ ] **Step 4: Implement `api.ts`, `useWorkbenchState.ts`, `HeaderBar.tsx`, and `CatalogSidebar.tsx`**

- `HeaderBar.tsx`: Brand title, live **Per-Source Sync Status Pill** (e.g., `5/5 Sources Live` / `Syncing 3/5...` / `4/5 Live · 1 Error`), Theme toggle, Export menu trigger, Settings drawer trigger.
- `CatalogSidebar.tsx`: Collapsible sidebar with search input, `"Lookup on Hugging Face"` toggle/results panel, facet filters (`Provider`, `Access`, `Min Context`, `Max Input Price`, `Has Scores`), compact rows with variant badge & context/price mini-badges, and `+ Custom Model` footer button.
- `useWorkbenchState.ts`: Polls `/api/sync/status` every 750ms while any source is `pending`/`syncing`, refreshes `/api/models` incrementally as sources become `ready`, and on first-run empty `pools` picks up to 4 distinct-provider flagship models via `pickDefaultFlagshipPool`.

- [ ] **Step 5: Run tests to verify pass and commit**

Run: `pnpm --filter @model-compare/web test -- CatalogSidebar`
Expected: PASS

```bash
git add apps/web
git commit -m "feat: add web workbench shell, sync polling, and catalog sidebar"
```

---

### Task 9: Sticky Pool Tray, Presets, Custom Modals & CSV/Markdown Export

**Files:**
- Create: `apps/web/src/components/PoolTray.tsx`
- Create: `apps/web/src/components/CustomModelModal.tsx`
- Create: `apps/web/src/components/ScoreOverridePopover.tsx`
- Create: `apps/web/src/lib/exportComparison.ts`
- Test: `apps/web/src/components/PoolTray.test.tsx`
- Test: `apps/web/src/lib/exportComparison.test.ts`

**Interfaces:**
- Consumes: `CanonicalModel`, `MetricDefinition`, `PoolPreset`, `CustomModel`, `ScoreOverride`
- Produces: `PoolTray`, `CustomModelModal`, `ScoreOverridePopover`, `exportComparisonToCsv(...)`, `exportComparisonToMarkdown(...)`

- [ ] **Step 1: Write failing tests for PoolTray unavailable placeholders (Review Focus #5) and CSV/Markdown export**

```tsx
// apps/web/src/components/PoolTray.test.tsx
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PoolTray } from "./PoolTray.js";

describe("PoolTray", () => {
  it("renders unavailable placeholder chip without dropping missing model IDs", () => {
    const onRemoveModel = vi.fn();
    render(
      <PoolTray
        poolIds={["m1", "missing-aa-model"]}
        models={[{ id: "m1", familyId: "m1", name: "Claude 4.5", creator: "Anthropic", variant: null, isOpenWeights: false, isCustom: false, metrics: {} }]}
        baselineModelId="m1"
        presets={[]}
        onRemoveModel={onRemoveModel}
        onPinBaseline={vi.fn()}
        onSelectPreset={vi.fn()}
        onSavePreset={vi.fn()}
        onDeletePreset={vi.fn()}
        onClearPool={vi.fn()}
      />
    );
    expect(screen.getByText(/Unavailable \(source offline \/ missing key\)/i)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Remove missing-aa-model/i));
    expect(onRemoveModel).toHaveBeenCalledWith("missing-aa-model");
  });
});

// apps/web/src/lib/exportComparison.test.ts
import { describe, expect, it } from "vitest";
import { exportComparisonToCsv, exportComparisonToMarkdown } from "./exportComparison.js";

describe("exportComparison", () => {
  it("exports raw scores and literal N/A for missing cells", () => {
    const models = [{ id: "m1", familyId: "m1", name: "Model A", creator: "C1", variant: null, isOpenWeights: false, isCustom: false, metrics: { gpqa: { value: 82.5, normalized: 82.5, isInherited: false, isOverridden: false, observations: [] } } }, { id: "m2", familyId: "m2", name: "Model B", creator: "C2", variant: null, isOpenWeights: true, isCustom: false, metrics: {} }];
    const metrics = [{ key: "gpqa", label: "GPQA", category: "reasoning", unit: "%", higherIsBetter: true, scaleMax: 100 }];
    expect(exportComparisonToCsv(models, metrics)).toContain("GPQA (%),82.5,N/A");
    expect(exportComparisonToMarkdown(models, metrics)).toContain("| GPQA (%) | 82.5 | N/A |");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @model-compare/web test -- PoolTray exportComparison`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `PoolTray.tsx`, `CustomModelModal.tsx`, `ScoreOverridePopover.tsx`, and `exportComparison.ts`**

Each pool chip gets a deterministic chart series color from a 10-color accessible palette, baseline pin toggle, and remove button; preset bar offers Load Preset dropdown, Save, Save As, Delete, and Clear. `CustomModelModal` creates a custom model (`name`, `creator`, `variant`, `isOpenWeights`, `contextLength`, `inputPricePer1M`, `outputPricePer1M`). `ScoreOverridePopover` patches or clears a single cell override.

- [ ] **Step 4: Run tests to verify pass and commit**

Run: `pnpm --filter @model-compare/web test -- PoolTray exportComparison`
Expected: PASS

```bash
git add apps/web/src/components apps/web/src/lib
git commit -m "feat: add pool tray presets, custom model modals, and CSV/Markdown export"
```

---

### Task 10: Categorized Comparison Matrix (`apps/web/src/components/ComparisonMatrix.tsx`)

**Files:**
- Create: `apps/web/src/components/ComparisonMatrix.tsx`
- Create: `apps/web/src/components/ProvenanceTooltip.tsx`
- Test: `apps/web/src/components/ComparisonMatrix.test.tsx`

**Interfaces:**
- Consumes: `CanonicalModel[]` (pool models + unavailable IDs), `MetricDefinition[]`, `baselineModelId`, `showSparse`, `normalizedMode`, `onPatchScore`
- Produces: `ComparisonMatrix`, `ProvenanceTooltip`

- [ ] **Step 1: Write failing tests for Matrix smart defaults, winners, baseline delta, and provenance**

```tsx
// apps/web/src/components/ComparisonMatrix.test.tsx
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ComparisonMatrix } from "./ComparisonMatrix.js";

describe("ComparisonMatrix", () => {
  it("filters sparse rows by default, highlights lowerIsBetter winners, shows baseline deltas, and reveals provenance tooltip", () => {
    const metrics = [
      { key: "swe", label: "SWE-bench", category: "coding", unit: "%", higherIsBetter: true, scaleMax: 100 },
      { key: "price", label: "Input Price", category: "ops", unit: "usd_per_1m", higherIsBetter: false, scaleMax: null },
      { key: "rare", label: "Rare Eval", category: "math", unit: "%", higherIsBetter: true, scaleMax: 100 }
    ] as const;
    const models = [
      { id: "m1", familyId: "m1", name: "M1", creator: "A", variant: null, isOpenWeights: false, isCustom: false, metrics: { swe: { value: 70, normalized: 70, isInherited: false, isOverridden: false, observations: [{ source: "epoch_ai", rawValue: 70, unit: "%", evaluatedAt: "2026-01-15", sourceUrl: "https://epoch.ai", isUserOverride: false }] }, price: { value: 5, normalized: 50, isInherited: false, isOverridden: false, priceRange: { min: 4, max: 6 }, observations: [] }, rare: { value: 55, normalized: 55, isInherited: false, isOverridden: false, observations: [] } } },
      { id: "m2", familyId: "m2", name: "M2", creator: "B", variant: null, isOpenWeights: true, isCustom: false, metrics: { swe: { value: 75, normalized: 75, isInherited: false, isOverridden: false, observations: [] }, price: { value: 1, normalized: 95, isInherited: false, isOverridden: false, observations: [] } } }
    ];
    render(<ComparisonMatrix models={models} metrics={[...metrics]} baselineModelId="m1" showSparse={false} normalizedMode={false} onPatchScore={vi.fn()} />);
    expect(screen.queryByText("Rare Eval")).toBeNull();
    expect(screen.getByText("+5.0")).toBeTruthy();
    expect(screen.getByTestId("cell-price-m2").getAttribute("data-winner")).toBe("true");
    fireEvent.mouseEnter(screen.getByTestId("cell-swe-m1"));
    expect(screen.getByText(/epoch_ai/i)).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @model-compare/web test -- ComparisonMatrix`
Expected: FAIL with missing `ComparisonMatrix.tsx`.

- [ ] **Step 3: Implement `ComparisonMatrix.tsx` and `ProvenanceTooltip.tsx`**

Render sticky model column headers (including unavailable placeholders if present), controls bar (Category filter pills, metric search, `Show sparse metrics` toggle, `Raw` vs `Normalized (0–100)` toggle), collapsible category sections (`Core / Shared`, `Coding & Agentic`, `Reasoning & Science`, `Math`, `Instruction & General`, `Cost, Speed & Specs`), tabular monospace cells with emerald winner styling, baseline delta pill, `Edited`/`Inherited` micro-badges, provenance popover, and inline click-to-patch score trigger.

- [ ] **Step 4: Run tests to verify pass and commit**

Run: `pnpm --filter @model-compare/web test -- ComparisonMatrix`
Expected: PASS

```bash
git add apps/web/src/components/ComparisonMatrix.tsx apps/web/src/components/ProvenanceTooltip.tsx apps/web/src/components/ComparisonMatrix.test.tsx
git commit -m "feat: add categorized comparison matrix with deltas and provenance tooltips"
```

---

### Task 11: Multi-Chart Suite (`ChartsPanel.tsx`), Sources/Settings Drawer & `App.tsx`

**Files:**
- Create: `apps/web/src/components/ChartsPanel.tsx`
- Create: `apps/web/src/components/SourcesSettingsDrawer.tsx`
- Modify: `apps/web/src/App.tsx`
- Modify: `apps/web/src/main.tsx`
- Test: `apps/web/src/components/ChartsPanel.test.tsx`

**Interfaces:**
- Consumes: `CanonicalModel[]`, `MetricDefinition[]`, `SyncSourceStatus[]`, `PublicSettings`, `computeModelAverageNormalized` from `@model-compare/shared`, `echarts`
- Produces: `ChartsPanel`, `SourcesSettingsDrawer`, wired root `App`

- [ ] **Step 1: Write failing tests for ChartsPanel option generation, Radar gaps, and log-scatter `$0` safety (Review Focus #1)**

Extract pure chart-series builder functions (`buildGroupedBarOption`, `buildRadarOption`, `buildScatterOption`, `computeParetoFrontier`) inside/alongside `ChartsPanel.tsx` so ECharts config logic is tested cleanly in Vitest without canvas fragility:
```tsx
// apps/web/src/components/ChartsPanel.test.tsx
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { buildRadarOption, buildScatterOption } from "./ChartsPanel.js";
import { SourcesSettingsDrawer } from "./SourcesSettingsDrawer.js";

describe("ChartsPanel builders", () => {
  it("excludes axes with <2 models and preserves null gaps in Radar", () => {
    const metrics = [
      { key: "swe", label: "SWE", category: "coding", unit: "%", higherIsBetter: true, scaleMax: 100 },
      { key: "gpqa", label: "GPQA", category: "reasoning", unit: "%", higherIsBetter: true, scaleMax: 100 },
      { key: "rare", label: "Rare", category: "math", unit: "%", higherIsBetter: true, scaleMax: 100 }
    ] as const;
    const models = [
      { id: "m1", familyId: "m1", name: "M1", creator: "A", variant: null, isOpenWeights: false, isCustom: false, metrics: { swe: { value: 70, normalized: 70, isInherited: false, isOverridden: false, observations: [] }, gpqa: { value: 80, normalized: 80, isInherited: false, isOverridden: false, observations: [] }, rare: { value: 90, normalized: 90, isInherited: false, isOverridden: false, observations: [] } } },
      { id: "m2", familyId: "m2", name: "M2", creator: "B", variant: null, isOpenWeights: true, isCustom: false, metrics: { swe: { value: 75, normalized: 75, isInherited: false, isOverridden: false, observations: [] } } },
      { id: "m3", familyId: "m3", name: "M3", creator: "C", variant: null, isOpenWeights: false, isCustom: false, metrics: { gpqa: { value: 65, normalized: 65, isInherited: false, isOverridden: false, observations: [] } } }
    ];
    const radar = buildRadarOption(models, [...metrics]);
    expect(radar.indicators.map((i) => i.name)).toEqual(["SWE", "GPQA"]);
    expect(radar.seriesData[1].value).toEqual([75, null]);
  });

  it("omits $0 models in log scatter mode without NaN and reports coverage labels", () => {
    const metrics = [{ key: "swe", label: "SWE", category: "coding", unit: "%", higherIsBetter: true, scaleMax: 100 }, { key: "input_price_per_1m", label: "Input $", category: "ops", unit: "usd_per_1m", higherIsBetter: false, scaleMax: null }] as const;
    const models = [
      { id: "free", familyId: "free", name: "Free", creator: "A", variant: null, isOpenWeights: true, isCustom: false, metrics: { swe: { value: 70, normalized: 70, isInherited: false, isOverridden: false, observations: [] }, input_price_per_1m: { value: 0, normalized: 100, isInherited: false, isOverridden: false, observations: [] } } },
      { id: "paid", familyId: "paid", name: "Paid", creator: "B", variant: null, isOpenWeights: false, isCustom: false, metrics: { swe: { value: 80, normalized: 80, isInherited: false, isOverridden: false, observations: [] }, input_price_per_1m: { value: 2.5, normalized: 50, isInherited: false, isOverridden: false, observations: [] } } }
    ];
    const scatter = buildScatterOption(models, [...metrics], { priceKey: "input_price_per_1m", yMetricKey: "avg_normalized", logScale: true });
    expect(scatter.skippedZeroPriceCount).toBe(1);
    expect(scatter.points).toHaveLength(1);
    expect(scatter.points[0].coverageLabel).toBe("1/1 benchmarks");
  });

  it("renders masked AA key state, attribution links, and Retry action in SourcesSettingsDrawer", () => {
    const onRetrySource = vi.fn();
    render(
      <SourcesSettingsDrawer
        open={true}
        sources={[{ id: "epoch_ai", label: "Epoch AI", state: "error", error: "Timeout", modelCount: 0, benchmarkCount: 0, attributionUrl: "https://epoch.ai" }]}
        settings={{ hasAaApiKey: true, aaApiKeyMasked: "aa_s...5678", theme: "dark", defaultShowSparse: false }}
        onClose={vi.fn()}
        onRetrySource={onRetrySource}
        onSaveSettings={vi.fn()}
      />
    );
    expect(screen.getByText(/aa_s\.\.\.5678/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /epoch\.ai/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(onRetrySource).toHaveBeenCalledWith("epoch_ai");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @model-compare/web test -- ChartsPanel`
Expected: FAIL with missing `ChartsPanel.tsx`.

- [ ] **Step 3: Implement `ChartsPanel.tsx`, `SourcesSettingsDrawer.tsx`, and wire `App.tsx`**

- `ChartsPanel.tsx`: Reusable responsive `EChartBox` wrapper around `echarts.init` + `ResizeObserver`. Renders:
  1. **Grouped Bar Chart** (benchmark/category selector, true scale or normalized toggle).
  2. **Normalized Radar Chart** (0–100 axes scored by `>= 2` pool models, `null` gap handling, warning + quick model toggles when >6 pool models).
  3. **Price-vs-Score Scatter Plot** (`Input` / `Output` / `Blended` $/1M X-axis with linear/log toggle, `Average Normalized Score` or single benchmark Y-axis with `k/N benchmarks` coverage tooltips, Pareto-optimal frontier line, and clean notice pill when `$0` models are excluded in log mode).
- `SourcesSettingsDrawer.tsx`: Slide-over showing per-source diagnostics, single-source Retry button, required attribution links, and masked Artificial Analysis API key form (Save / Clear).
- `App.tsx`: Connects `HeaderBar`, collapsible `CatalogSidebar`, sticky `PoolTray`, `Matrix` | `Charts` workspace tabs, `CustomModelModal`, `ScoreOverridePopover`, and `SourcesSettingsDrawer`.

- [ ] **Step 4: Run tests to verify pass and commit**

Run: `pnpm --filter @model-compare/web test`
Expected: PASS

```bash
git add apps/web/src
git commit -m "feat: add ECharts comparison suite, settings drawer, and root App workbench"
```

---

### Task 12: End-to-End Integration, Build & Live Sync Smoke Verification

**Files:**
- Modify: `package.json` (ensure `dev`, `build`, `start`, `test`, `typecheck` scripts run cleanly across all packages)

**Interfaces:**
- Consumes: Complete `@model-compare/shared`, `apps/server`, and `apps/web` packages
- Produces: Verified production build (`apps/web/dist` served by `apps/server`) and passing full test/typecheck suite

- [ ] **Step 1: Run full workspace typecheck and unit test suite**

Run: `pnpm typecheck && pnpm test`
Expected: Exit code `0`, all shared, server, and web unit tests pass.

- [ ] **Step 2: Build shared, web, and server bundles**

Run: `pnpm build`
Expected: `packages/shared`, `apps/server`, and `apps/web/dist` compile cleanly with zero TypeScript/Vite errors.

- [ ] **Step 3: Smoke-test production server against live free APIs**

Start `pnpm start` (or `node apps/server/dist/index.js` in background), poll `GET http://localhost:3001/api/sync/status` until startup sync settles, verify `GET http://localhost:3001/api/models` returns unified live models with multi-source benchmark observations, verify `GET http://localhost:3001/` serves the HTML bundle, and stop the server cleanly.

- [ ] **Step 4: Final commit**

```bash
git add -A
git commit -m "chore: verify full build, tests, and live API sync integration"
```
