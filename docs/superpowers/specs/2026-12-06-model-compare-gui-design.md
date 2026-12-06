# Model Compare GUI (`model_compare_gui`) — Design Specification

**Date:** 2026-12-06  
**Workspace:** `/run/media/saksham/Saksham/Code/Projects/model_compare_gui`  
**Status:** Ready for User Approval

---

## 1. Intent & Why

Choosing between frontier proprietary LLMs (OpenAI, Anthropic, Google, xAI, etc.) and open-weights releases (DeepSeek, Qwen, Llama, Mistral, etc.) requires comparing multiple capability benchmarks alongside context limits, pricing, and inference speed. Public leaderboards scatter this data across disconnected sites, use inconsistent model identifiers, and often lack an easy pool-based comparison workflow.

`model_compare_gui` is a local web workbench that fetches live, up-to-date LLM catalogs and benchmark scores from free public APIs/datasets on startup, normalizes models into a single searchable directory, and lets the user stage models into a **Comparison Pool** to inspect side-by-side metrics, deltas, and multi-chart trade-offs.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Zero-signup out-of-the-box utility:** Work immediately on first launch with zero API keys by aggregating keyless public benchmark and model feeds (`Epoch AI`, `LiveBench`, `Hugging Face Open LLM Leaderboard`, `OpenRouter`, `Models.dev`), while optionally supporting a free `Artificial Analysis` API key for composite capability indexes, output speed (tok/s), and latency (TTFT).
- **Live, honest data:** Fetch fresh model and benchmark data live per session on startup with per-source sync status and partial-failure isolation; surface `N/A` explicitly for unmeasured benchmarks and show source + evaluation date provenance on every score.
- **Pool-centric comparison workbench:** Split Workbench UI featuring a collapsible Catalog Sidebar, a persistent Pool Tray with named pool presets and pinned-baseline deltas, a categorized Comparison Matrix, interactive Charts (Grouped Bar, normalized Radar, Price-vs-Score Scatter), and CSV/Markdown export.
- **Unified entities + custom flexibility:** Merge matching models across upstream sources while preserving distinct reasoning-effort variants, allow on-demand lookup of deeper Hugging Face open-weights models, and let users locally add custom models or override/patch missing scores.

### Non-Goals
- **Non-LLM media benchmarks:** Image generation, video generation, TTS/STT, and standalone embedding model leaderboards are out of scope for v1 (text/multimodal-input LLMs only).
- **Live prompt playground / evaluation runner:** The app displays published benchmarks and specs; it does not execute LLM inference or run benchmarks against user prompts.
- **Multi-user cloud SaaS:** Built strictly as a single-user local web app (`localhost`), with no login system or hosted multi-tenant storage.

### Anti-Goals
- **Silent score fabrication or zero-filling:** Missing benchmark scores must never be rendered as `0`, interpolated, or silently averaged.
- **Stale bundled benchmark snapshots:** The app must not ship or load a hardcoded fallback benchmark catalog; startup sync fetches live upstream feeds into session memory. (Only user-created state—saved pools, custom models, score patches, and settings—persists across restarts.)
- **Collapsing reasoning variants:** Distinct reasoning-effort tiers (e.g., `high` vs `medium` vs `non-thinking`) must remain distinct selectable entries rather than overwriting or averaging each other.
- **Unbounded startup scraping:** Startup must not download thousands of obscure community fine-tunes from Hugging Face if doing so stalls launch or floods the catalog.

---

## 3. Constraints

- **Environment:** Linux workspace with Node.js `v22.23.5` and `pnpm 12.26.0` available.
- **Free API & Attribution Realities:**
  - No single free keyless API provides both every frontier proprietary model and all granular individual benchmarks, making multi-source aggregation necessary.
  - `Epoch AI` (CC-BY), `LiveBench` (CC-BY-4.0), and `Artificial Analysis` free tier require attribution; source attribution and origin links must be displayed in cell tooltips and the Sources drawer.
  - Optional `Artificial Analysis` free API key (`x-api-key`) must remain stored locally on the backend, masked in responses, and transmitted only to `artificialanalysis.ai`.
- **Network & Partial Failure:** Because startup sync relies on live upstream HTTP requests across multiple independent sites, one failing/rate-limited source must not block the remaining sources or crash the UI.
- **Session vs Persistent Boundary:** Upstream catalog/benchmark data lives in server session memory (`SessionCatalog`) refreshed on startup and via manual re-sync; user state persists locally in a single server-side JSON file (`.data/user-state.json`).

---

## 4. Architectural Approaches Considered

1. **Unified TypeScript Monorepo (`Node 22 + Hono + React/Vite/Tailwind + Local JSON Store`) — Selected**
   - Single `pnpm` workspace containing shared TypeScript/Zod contracts (`packages/shared`), a local Hono API + sync server (`apps/server`), and a React/Vite frontend (`apps/web`).
   - Fetches and parses ZIP/CSV/JSON feeds concurrently in Node (`fflate` + `csv-parse`), resolves canonical entities in memory, and persists user state atomically to `.data/user-state.json`.
   - **Trade-offs:** Unified single-language codebase, zero cross-language type drift, single `pnpm dev` / `pnpm start` workflow; relies on JS CSV/ZIP libraries rather than Python's `epochai` package.

2. **Python FastAPI Backend + React Frontend (`uv + FastAPI + SQLite + React/Vite`)**
   - Uses Python (`httpx`, `epochai`, `rapidfuzz`) for data ingestion and FastAPI for JSON APIs, paired with a React/Vite UI.
   - **Trade-offs:** Strong Python data tooling, at the cost of coordinating two runtimes (`uv` + `pnpm`) and duplicating/generating API schemas.

3. **Vite Dev-Middleware Proxy + Local JSON Files (`React/Vite + Custom Plugin`)**
   - Eliminates a standalone server by running upstream fetches inside Vite dev middleware.
   - **Trade-offs:** Minimal boilerplate, but couples backend syncing to Vite's dev server lifecycle and complicates standalone/production execution.

**Decision:** User selected **Approach 1 (Unified TypeScript Monorepo)**.

---

## 5. System Design

### 5.1 Project Structure
```text
model_compare_gui/
├── package.json              # pnpm workspace scripts (dev, build, start, test)
├── pnpm-workspace.yaml
├── packages/
│   └── shared/               # Zod schemas & shared TS types (models, metrics, pools, sync status)
└── apps/
    ├── server/               # Node 22 + Hono API server, upstream connectors, entity resolver, JSON state store
    └── web/                  # React + TypeScript + Vite + Tailwind + Charts UI
```

### 5.2 Upstream Data Sources & Sync Engine (`apps/server`)

On server startup (and triggered on demand via `POST /api/sync`), the server executes all enabled connectors in parallel with per-source timeouts (e.g., 15s–20s per source) and isolated error capture:

1. **OpenRouter (`GET https://openrouter.ai/api/v1/models`) — Keyless**
   - Provides live model catalog IDs (`provider/slug`), names, `created` timestamps, `context_length`, `top_provider.max_completion_tokens`, input/output modalities, and per-token `pricing.prompt` / `pricing.completion` (normalized to USD per 1M tokens).
2. **Models.dev (`GET https://models.dev/api.json`) — Keyless**
   - Cross-verifies provider metadata, open-weights status, model release info, context/output limits, and pricing.
3. **Epoch AI (`epoch.ai/benchmarks/use-this-data` ZIP/CSV + `epoch.ai/data/all_ai_models.csv`) — Keyless**
   - Fetches Epoch AI's benchmark ZIP/CSV package (`fflate` + `csv-parse`) for individual frontier benchmark runs (e.g., SWE-bench Verified, GPQA Diamond, FrontierMath, OTIS Mock AIME, Humanity's Last Exam, etc.) with run dates and source metadata.
4. **LiveBench (`livebench.ai` / `livebench.github.io` public scoreboard data) — Keyless**
   - Fetches LiveBench's public scoreboard dataset for contamination-free category scores: Reasoning, Coding, Math, Data Analysis, Language, Instruction Following, and Global Average.
5. **Hugging Face Open LLM Leaderboard (`https://datasets-server.huggingface.co/rows`) — Keyless**
   - **Startup slice:** Fetches the top ~250 rows (`dataset=open-llm-leaderboard/contents&config=default&split=train`, paginated in chunks of `length=100`) to capture notable open-weights models across `MMLU-Pro`, `GPQA`, `MATH Lvl 5`, `IFEval`, `BBH`, `MuSR`, `Average`, parameter count, and license without stalling launch or flooding the catalog.
   - **On-demand lookup (`GET /api/hf-search?q=...`):** Queries HF Datasets Server `/search` (or `/filter`) so the user can import any deeper community/fine-tuned HF model into the active session catalog and add it directly to the pool.
6. **Artificial Analysis (`GET https://artificialanalysis.ai/api/v2/language/models/free`) — Optional Free API Key**
   - Enabled only when the user saves an `x-api-key` in Settings. Adds composite Intelligence, Coding, and Agentic indexes, capability verticals, median output throughput (`tok/s`), median latency (`TTFT` seconds), and pricing cross-checks.

### 5.3 Canonical Entity Resolution, Normalization & Provenance

- **Canonical Model Identity & Variant Inheritance:**
  - Normalizes raw identifiers by stripping provider prefixes (`openai/`, `anthropic/`, `google/`, `meta-llama/`, `deepseek/`), normalizing delimiters/case, and mapping known alias patterns (`claude-sonnet-4-5` ↔ `Claude 4.5 Sonnet`).
  - **Variant Preservation & Spec Inheritance *(engineering call)*:** Explicit reasoning/thinking modifiers (`thinking`, `non-thinking`, `low`, `medium`, `high`, `xhigh`, `max`) are extracted into a structured `variant` field and kept as distinct canonical entries when scored separately, grouped softly via `familyId`. When a scored variant lacks its own catalog listing, it automatically inherits operational specs (`pricing`, `context_length`, `max_output_tokens`, `isOpenWeights`, `releaseDate`) from its un-varied `familyId` sibling (tagged `"inherited from family"` in provenance). Un-varied base entries with zero standalone benchmark scores are hidden from the catalog whenever scored variants exist for that family.
- **Canonical Pricing & Multi-Host Precedence:**
  - Multi-host listings for the same open-weights model (e.g., Groq, Together, Bedrock, OpenRouter) collapse into a single canonical model entry, explicitly excluding `$0` / `:free` promotional tiers.
  - **Catalog Spec & Pricing Precedence:** User Override > Official First-Party API (via Models.dev) > OpenRouter paid route > Models.dev median paid host > Artificial Analysis pricing fallback (used only when catalog pricing is missing). Hovering a price cell displays the full multi-host price range (`min–max`) in the provenance tooltip.
  - **Benchmark Score Precedence:** User Override > Specialized Benchmark Source (`Epoch AI` / `LiveBench` / `Hugging Face`) > Aggregator Composite (`Artificial Analysis`).
- **Metric Normalization (`0–100`) & Partial-Coverage Charting:**
  - Every metric is typed under a category (`coding`, `reasoning`, `math`, `general`, `ops`) with `higherIsBetter: boolean`, `unit` (`%`, `index`, `elo`, `usd_per_1m`, `tokens`, `tok_per_s`, `seconds`), and `scaleMax` (when bounded, e.g., `100` for `%`).
  - Bounded percentage benchmarks (`unit === "%"`) always map directly to their true `0–100` scale.
  - Unbounded metrics (`index`, `elo`, `usd_per_1m`, `tokens`, `tok_per_s`, `seconds`) scale via **catalog-wide min-max normalization** against the full synced session catalog (inverting lower-is-better metrics like price and `TTFT` when normalized), keeping normalized values stable as you add/remove pool models.
  - Every cell stores `observations[]` (`source`, `rawValue`, `unit`, `evaluatedAt`, `sourceUrl`, `isUserOverride`) so hovering any number displays exact provenance.
  - **Radar & Scatter Coverage Rules:**
    - **Radar Chart:** Displays axes scored by `>= 2` models in the pool, plotting available vertices and explicitly handling `N/A` gaps (dashed gap or omitted vertex with clear legend indicator) rather than zero-filling.
    - **Price-vs-Score Scatter Plot:** When the Y-axis is set to `"Average Normalized Score"`, each model's Y-value averages its own available normalized capability benchmarks (`coding`, `reasoning`, `math`, `general`) and renders a visible coverage badge/label (e.g., `"5/7 benchmarks"`) in tooltips and labels.
- **Custom Models & Score Overrides:**
  - Users can create custom models or patch/add scores for any benchmark on any model. These persist in `.data/user-state.json` (`customModels`, `scoreOverrides`) and merge onto the live session catalog at read time with a visible `"Custom"` / `"Edited"` indicator.

### 5.4 Persistence & Session Lifecycle

- **Session Store (`SessionCatalog` in server memory):**
  - Starts empty (`syncState = "syncing"`) on boot; runs startup sync immediately.
  - Exposes `GET /api/sync/status` (or SSE/polling endpoint) showing per-source progress (`pending` | `syncing` | `ready` | `error`, model count, timestamp, error message).
  - `POST /api/sync` forces a fresh fetch of all sources (or a single failed source).
- **Persistent User State (`.data/user-state.json` written atomically via temp-file rename):**
  - `pools`: list of `{ id, name, modelIds, baselineModelId, isActive, createdAt, updatedAt }`.
  - `pinnedHfModels` *(engineering call)*: list of `{ modelId, hfRepoId, lastReferencedAt }` — records any deeper community HF model imported via on-demand search that gets saved into a pool or patched with a score override. On startup sync, the server live-fetches those specific rows from HF Datasets Server (`/filter`) alongside the top ~250 slice so saved pools work across restarts without persisting stale benchmark snapshots.
  - `customModels`: list of `{ id, name, creator, variant, isOpenWeights, specs, createdAt }`.
  - `scoreOverrides`: list of `{ modelId, metricKey, value, note, updatedAt }`.
  - `settings`: `{ aaApiKey?, theme, defaultShowSparse }`.
- **Unresolved Pool Members *(engineering call)*:**
  - If a saved pool references a model whose upstream source failed to sync or requires an unconfigured Artificial Analysis key, the Pool Tray and Matrix render an explicit `"Unavailable (source offline / missing key)"` placeholder rather than silently dropping the saved entry.
- **First-Launch Pool Seeding Rule:**
  - When the UI finishes initial sync and finds no saved active pool in `.data/user-state.json`, it automatically selects up to 4 flagship models from distinct major providers (prioritizing highest benchmark coverage and newest release dates) into the active Pool Tray so the comparison canvas renders immediately with real numbers.

### 5.5 UI/UX Architecture (`apps/web`) — Dark-First Technical Workbench

- **Visual Direction:**
  - Dark-first slate/obsidian surface (`#0B0F14` / `#111820`) with crisp hairline borders, a top-bar Light mode toggle, `font-variant-numeric: tabular-nums` monospace numbers, and subtle semantic emerald/amber/muted highlights.
- **Layout Zones:**
  1. **Top Header Bar:**
     - Brand title, live **Per-Source Sync Status Pill** (e.g., `5/5 Sources Live` or `4/5 Live · 1 Error`, clicking opens the Sources & Settings Drawer), Theme Toggle, and `Export` (`CSV` / `Markdown`) menu.
  2. **Collapsible Left Catalog Sidebar:**
     - Search input across all synced models + `"Lookup on Hugging Face"` button/mode when users want deeper open-weights fine-tunes.
     - Facet filters: Provider/Creator, Open-Weights vs Proprietary, Min Context Window, Max Input Price ($/1M), and `"Has Benchmark Scores"` toggle.
     - Compact model list showing name, variant tag, creator, context/price mini-badges, and one-click `+ Pool` / `In Pool ✓` toggle.
     - Footer action: `+ Custom Model`.
  3. **Sticky Top Pool Tray:**
     - Horizontal chips for every model currently in the pool, each color-coded to match chart series, with `Pin Baseline` (target/star button) to calculate `+/-` deltas across the matrix, and `×` remove.
     - Pool preset controls: Preset Switcher dropdown, `Save`, `Save As`, `Delete`, `Clear`.
  4. **Main Comparison Canvas (`Matrix` tab & `Charts` tab):**
     - **Matrix Tab:**
       - Controls: Category filter chips (`All`, `Coding & Agentic`, `Reasoning & Science`, `Math`, `Instruction & General`, `Cost, Speed & Specs`), metric search, `Show sparse metrics (<2 pool models)` toggle (OFF by default), and `Raw` vs `Normalized (0–100)` toggle.
       - Categorized collapsible sections with sticky model header columns.
       - Auto-promoted `Core / Shared` section at the top for metrics scored by the most models in the current pool.
       - Each cell renders raw score (or normalized bar), emerald highlight for best-in-row (respecting `higherIsBetter`), `+/-` delta against the pinned baseline model, muted `N/A` for missing values, provenance tooltip on hover, and inline click-to-patch score action.
     - **Charts Tab:**
       - **Grouped Bar Chart:** Side-by-side comparison for selected benchmark(s) or metric group.
       - **Normalized Radar / Spider Chart:** Multi-axis 0–100 capability fingerprint across benchmarks scored by `>= 2` pool models, explicitly marking `N/A` gaps (with a clean pool selector/cap toggle if >6 models are staged so the radar never becomes illegible).
       - **Price-vs-Score Scatter Plot:** Input/Output/Blended $/1M tokens (X-axis, toggleable log/linear) vs selected benchmark or average normalized score over available benchmarks (Y-axis, with explicit `k/N benchmarks` coverage labels), highlighting Pareto-efficient models.
  5. **Sources & Settings Drawer:**
     - Per-source sync diagnostics (model count, benchmark count, last fetched time, error details, single-source `Retry` button, attribution links).
     - Optional Artificial Analysis free API key input (masked display, saved locally to `.data/user-state.json`, triggers AA sync on save).

### 5.6 API Surface (`apps/server`)

- `GET /api/sync/status` — Current sync state per upstream source and last updated timestamps.
- `POST /api/sync` — Re-sync all sources or `{ sourceId }` on demand.
- `GET /api/models` — Merged session catalog (canonical models + benchmark metrics + user custom models & overrides).
- `GET /api/hf-search?q=...` — On-demand query to Hugging Face Datasets Server; optionally adds selected result into session catalog.
- `GET /api/pools`, `POST /api/pools`, `PATCH /api/pools/:id`, `DELETE /api/pools/:id` — Persistent pool presets & active pool state.
- `POST /api/custom-models`, `DELETE /api/custom-models/:id` — Persistent user-added models.
- `PUT /api/score-overrides`, `DELETE /api/score-overrides` — Persistent per-cell custom benchmark score patches.
- `GET /api/settings`, `PUT /api/settings` — Theme, sparse toggle default, and masked Artificial Analysis API key management.

---

## 6. Left to the Builder

- **Exact upstream payload inspection & resilient parsing:** Confirm the live download path/column headers on `epoch.ai/benchmarks/use-this-data` and `livebench.ai` / `livebench.github.io` during implementation and write parser unit tests backed by real captured payload fixtures.
- **Entity-matching alias table & normalization heuristics:** Tune the canonical name normalizer and regression-test it against real model strings across OpenRouter, Models.dev, Epoch AI, LiveBench, Hugging Face, and Artificial Analysis.
- **Charting & table library choices:** Choose concrete frontend dependencies (e.g., `echarts` or `recharts` for Bar/Radar/Scatter, `lucide-react` for icons) and exact responsive breakpoints.
- **JSON state store & error-handling specifics:** Atomic write helper (`writeFile` + `rename`) with schema validation, HTTP retry/backoff settings, and dev proxy configuration (`vite.config.ts`).
