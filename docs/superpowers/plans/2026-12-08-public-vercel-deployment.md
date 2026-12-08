# Public Vercel deployment implementation plan

**Goal**

Publish the model comparison workbench on Vercel with access for anyone and private workspace state in each browser.

**Architecture**

Reuse the Hono workbench routes and sync engine in the browser for the public build. Keep the file-backed store for local runs and use browser storage for the public build. A stateless Vercel function fetches the existing keyless public data sources.

## Acceptance criteria

- The public production URL opens without sign-in and serves the workbench and its assets.
- The hosted API serves only fixed public data operations. It accepts no API keys or custom upstream URLs.
- Pools, custom models, score edits, and preferences survive reload in the same browser and remain separate across browser profiles.
- The public build still supports live synchronization and Hugging Face lookup. One upstream failure leaves the other sources usable.
- Local startup, file-backed persistence, and optional Artificial Analysis support retain their existing behavior.
- The deployment includes only the source and configuration required to build the app. Local data and credentials are excluded.

## Tasks

- [x] DEP-02. Terra extracts browser-safe state mutations while preserving the local file adapter. Add a storage regression test.
- [x] DEP-03. Terra integrates browser-local state, public sync, and keyless settings in the web build. Add a browser-workspace regression test.
- [x] DEP-04. Terra adds and tests the Vercel upstream function and its build configuration.
- [x] DEP-05. Astra adds the keyless guard in the shared API and coordinates the approved test, typecheck, and build commands with Terra.
- [x] DEP-06. Sol independently verifies architecture boundaries and acceptance evidence. Resolve confirmed defects before deployment.
- [x] DEP-07. Astra deploys the verified workspace through Vercel MCP and confirms unauthenticated access and live feed responses.
