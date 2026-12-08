import { gzipSync } from "node:zlib";
import { fetchEpochAi } from "./epochAi.js";
import {
  fetchHuggingFaceByIds,
  fetchHuggingFaceTopSlice,
  searchHuggingFace,
} from "./huggingFace.js";
import { fetchLiveBench } from "./liveBench.js";
import { fetchModelsDev } from "./modelsDev.js";
import { fetchOpenRouter } from "./openrouter.js";
import type { RawModelRecord } from "./types.js";

const sources: Record<string, () => Promise<RawModelRecord[]>> = {
  openrouter: fetchOpenRouter,
  models_dev: fetchModelsDev,
  epoch_ai: fetchEpochAi,
  livebench: fetchLiveBench,
  huggingface: fetchHuggingFaceTopSlice,
};

const MAX_BODY_BYTES = 8192;
const HF_REPO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;

async function readBody(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const body = Buffer.concat(chunks);
    return JSON.parse(body.toString("utf8"));
  } catch {
    return null;
  }
}

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

export async function handlePublicUpstream(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const source = url.searchParams.get("source") ?? "";
  const expectedMethod = source === "huggingface_pinned" ? "POST" : "GET";
  if (request.method !== expectedMethod) {
    return jsonError("Method not allowed", 405);
  }

  let fetchRecords: () => Promise<RawModelRecord[]>;
  if (Object.hasOwn(sources, source)) {
    fetchRecords = sources[source];
  } else if (source === "huggingface_search") {
    const query = url.searchParams.get("q")?.trim() ?? "";
    if (!query || query.length > 200) {
      return jsonError("Invalid search query", 400);
    }
    fetchRecords = () => searchHuggingFace(query);
  } else if (source === "huggingface_pinned") {
    const body = await readBody(request);
    const ids = typeof body === "object" && body !== null && "ids" in body
      ? body.ids
      : undefined;
    if (!Array.isArray(ids) || ids.length > 20 ||
      !ids.every((id): id is string => typeof id === "string" && HF_REPO_ID.test(id))) {
      return jsonError("Invalid model IDs", 400);
    }
    fetchRecords = () => fetchHuggingFaceByIds(ids);
  } else {
    return jsonError("Unknown source", 400);
  }

  try {
    const records = await fetchRecords();
    const json = JSON.stringify({ records });
    const headers = new Headers({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      Vary: "Accept-Encoding",
    });
    if (request.method === "GET") {
      headers.set("Vercel-CDN-Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
    }
    if (/\bgzip\b/i.test(request.headers.get("accept-encoding") ?? "")) {
      headers.set("Content-Encoding", "gzip");
      return new Response(gzipSync(json), { headers });
    }
    return new Response(json, { headers });
  } catch {
    return jsonError("Upstream source unavailable", 502);
  }
}
