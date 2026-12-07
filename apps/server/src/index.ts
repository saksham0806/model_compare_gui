import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.js";
import { createUserStateStore } from "./state/userStateStore.js";
import { createSyncEngine } from "./sync/syncEngine.js";

const userStatePath =
  process.env.USER_STATE_PATH ??
  resolve(import.meta.dirname, "../../../.data/user-state.json");
const webDistDir = resolve(import.meta.dirname, "../../web/dist");
const indexHtmlPath = resolve(webDistDir, "index.html");

const userStateStore = createUserStateStore(userStatePath);
const syncEngine = createSyncEngine({ userStateStore });
const app = createApp({ userStateStore, syncEngine });

function isApiPath(path: string): boolean {
  return path === "/api" || path.startsWith("/api/");
}

if (existsSync(indexHtmlPath)) {
  const staticRoot = relative(process.cwd(), webDistDir) || ".";
  const serveAsset = serveStatic({ root: staticRoot });
  const serveSpaIndex = serveStatic({ root: staticRoot, path: "index.html" });

  app.use("*", async (c, next) => {
    if (isApiPath(c.req.path)) {
      return next();
    }
    return serveAsset(c, next);
  });

  app.get("*", async (c, next) => {
    if (isApiPath(c.req.path)) {
      return next();
    }
    return serveSpaIndex(c, next);
  });
}

void syncEngine.syncAll();

const port = Number(process.env.PORT || 3001);

serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`Model Compare server listening on http://localhost:${info.port}`);
  },
);
