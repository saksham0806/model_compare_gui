# Usage Guide — Model Compare GUI

A local web workbench that live-syncs up-to-date LLM models, specs, pricing, and benchmark scores from free public sources and lets you compare models side by side in a pool.

## Prerequisites

- **Node.js** `>= 22.0.0`
- **pnpm** (`corepack enable` or installed globally)

Install workspace dependencies once:

```bash
pnpm install
```

## Running the App

### Development Mode (Hot Reload)

```bash
pnpm dev
```

- Starts the Hono API server on `http://localhost:3001` and the Vite UI dev server on `http://localhost:5173` (proxying `/api` to `3001`).
- Open **`http://localhost:5173`** in your browser.

### Production Mode (Single Server)

```bash
pnpm build && pnpm start
```

- Compiles `packages/shared`, `apps/server`, and `apps/web/dist`, then serves both the API and built UI from **`http://localhost:3001`**.

### Optional Environment Variables

- `PORT` — Server port (default: `3001`)
- `USER_STATE_PATH` — Path for persisted pools, custom models, score patches, and settings (default: `.data/user-state.json`)

## Using the Workbench

1. **Live Startup Sync & Optional Artificial Analysis Key**
   - On startup, the server fetches live data from **OpenRouter**, **Models.dev**, **Epoch AI**, **LiveBench**, and **Hugging Face Open LLM Leaderboard** into session memory (no API keys needed).
   - Click the top-bar **Sync Status pill** (e.g., `5/5 Sources Live`) to open **Sources & Settings**—inspect source counts/errors, retry individual feeds, or enter an optional free **Artificial Analysis** API key (`x-api-key`) to unlock composite intelligence indexes, output speed (`tok/s`), and latency (`TTFT`).

2. **Browse, Filter & Stage Models into a Pool**
   - Use the **Catalog Sidebar** on the left to search by model name or filter by creator, **Open-Weights vs. Proprietary**, minimum context window, max input price (`$/1M`), and benchmark coverage.
   - Click **`+ Pool`** on any row to add or remove it from your active **Pool Tray** (on first launch with no saved pool, up to 4 flagship models across distinct providers are pre-selected automatically).
   - Need an obscure or fine-tuned open-weights checkpoint? Switch to **Lookup on Hugging Face** inside the sidebar to search the full Open LLM Leaderboard and import it into your session.

3. **Manage Pool Presets & Custom Entries**
   - In the sticky **Pool Tray**, click the **Pin** button on any model chip to set it as the baseline for `+/-` deltas in the matrix.
   - Save, switch, rename (`Save As`), delete, or clear named pool presets—saved locally in `.data/user-state.json`.
   - Click **`+ Custom Model`** to add private or unreleased models, or click the edit icon inside any matrix cell to patch or override a benchmark score locally.

4. **Compare in Matrix & Charts Views**
   - **Matrix Tab:** Inspect categorized metrics (`Core / Shared`, `Coding & Agentic`, `Reasoning & Science`, `Math`, `Instruction & General`, `Cost, Speed & Specs`). Missing benchmarks appear honestly as `N/A`, best-in-row values highlight in emerald, and hovering any cell opens a **Provenance Tooltip** with source attribution, evaluation date, and multi-host price ranges. Use **`Show sparse metrics`** to reveal single-model metrics and toggle **`Raw` / `Normalized (0–100)`**.
   - **Charts Tab:** Compare your pool visually with a **Grouped Bar Chart**, a **Normalized Radar Chart** (axes covered by 2+ pool models, preserving `N/A` gaps), and a **Price-vs-Score Scatter Plot** (linear/log X-axis with Pareto frontier and benchmark coverage badges).

5. **Export & Theme**
   - Use the top-right **Export** menu to download the active pool comparison as **CSV** or **Markdown**.
   - Toggle between **Dark** (default) and **Light** themes from the header or Settings drawer.

## Useful Commands

```bash
pnpm typecheck   # Typecheck shared, server, and web packages
pnpm test        # Run all workspace unit/integration tests (Vitest)
pnpm build       # Build all packages and Vite production bundle
```
