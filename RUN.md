# Running Model Compare GUI

See [usage.md](usage.md) for setup and app commands.

## Catalogue sorting

From the workspace root, run the catalogue sidebar tests:

```sh
pnpm --filter @model-compare/web test src/components/CatalogSidebar.test.tsx
```

The ordering regression covers the initial release date sort, alphabetical sorting, and switching to the original benchmark coverage order. It also covers equal release dates and missing or invalid dates.

The catalogue tests passed in the 121-test workspace run.

## Public Vercel build

Production is available at [model-compare-gui.vercel.app](https://model-compare-gui.vercel.app).

The Vercel project uses the workspace root and builds with `vercel.json`. The public build saves workspace data in the current browser and fetches the keyless model and benchmark feeds through `/api/upstream`. Local development still uses the file-backed workspace described in [usage.md](usage.md).

```sh
pnpm test
pnpm typecheck
VITE_PUBLIC_WORKBENCH=1 pnpm build
```

The workspace tests, typecheck, and public build passed. Vite reported its bundle-size warning for the main JavaScript chunk.

Vercel deployment `dpl_Amu29gTS3s1z1o3f1K1XWCUEYrB1` reached `READY`. Unauthenticated checks passed for the page, its compiled assets, all five keyless feeds, Hugging Face search, and a pinned-model lookup. The hosted settings route returned `404`, and an Artificial Analysis request was rejected.

## Removing a model from the comparison table

```sh
pnpm --filter @model-compare/web test src/App.test.tsx src/components/ComparisonMatrix.test.tsx
```

The App integration test checks that removing the baseline from its column heading removes that column, keeps the other model, and saves the pool with its baseline cleared.

The comparison tests passed in the 121-test workspace run.
