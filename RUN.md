# Running Model Compare GUI

See [usage.md](usage.md) for setup and app commands.

## Catalogue sorting

From the workspace root, run the catalogue sidebar tests:

```sh
pnpm --filter @model-compare/web test src/components/CatalogSidebar.test.tsx
```

The ordering regression covers the initial release date sort, alphabetical sorting, and switching to the original benchmark coverage order. It also covers equal release dates and missing or invalid dates.

Test execution is pending explicit approval.

## Removing a model from the comparison table

```sh
pnpm --filter @model-compare/web test src/App.test.tsx src/components/ComparisonMatrix.test.tsx
```

The App integration test checks that removing the baseline from its column heading removes that column, keeps the other model, and saves the pool with its baseline cleared.

Test execution is pending explicit approval.
