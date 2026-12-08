import { gunzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { handlePublicUpstream } from "./publicUpstream.js";
import { fetchOpenRouter } from "./openrouter.js";

vi.mock("./openrouter.js", () => ({
  fetchOpenRouter: vi.fn(async () => [{ sourceModelId: "example" }]),
}));
vi.mock("./modelsDev.js", () => ({ fetchModelsDev: vi.fn(async () => []) }));
vi.mock("./epochAi.js", () => ({ fetchEpochAi: vi.fn(async () => []) }));
vi.mock("./liveBench.js", () => ({ fetchLiveBench: vi.fn(async () => []) }));
vi.mock("./huggingFace.js", () => ({
  fetchHuggingFaceTopSlice: vi.fn(async () => []),
  fetchHuggingFaceByIds: vi.fn(async () => []),
  searchHuggingFace: vi.fn(async () => []),
}));

describe("public upstream endpoint", () => {
  it("returns records and caches a successful public source", async () => {
    const response = await handlePublicUpstream(
      new Request("https://example.test/api/upstream?source=openrouter"),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ records: [{ sourceModelId: "example" }] });
    expect(response.headers.get("Vercel-CDN-Cache-Control")).toContain("s-maxage");
  });

  it("compresses responses when requested by the client", async () => {
    const response = await handlePublicUpstream(
      new Request("https://example.test/api/upstream?source=openrouter", {
        headers: { "Accept-Encoding": "gzip" },
      }),
    );
    expect(response.headers.get("Content-Encoding")).toBe("gzip");
    const decoded = gunzipSync(Buffer.from(await response.arrayBuffer())).toString();
    expect(JSON.parse(decoded)).toEqual({ records: [{ sourceModelId: "example" }] });
  });

  it("does not leak upstream error details", async () => {
    vi.mocked(fetchOpenRouter).mockRejectedValueOnce(new Error("sensitive upstream detail"));
    const response = await handlePublicUpstream(
      new Request("https://example.test/api/upstream?source=openrouter"),
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Upstream source unavailable" });
    expect(response.headers.get("Vercel-CDN-Cache-Control")).toBeNull();
  });

  it("rejects unsupported sources and invalid search queries", async () => {
    for (const query of ["source=artificial_analysis", "source=huggingface_search&q=", `source=huggingface_search&q=${"a".repeat(201)}`]) {
      const response = await handlePublicUpstream(
        new Request(`https://example.test/api/upstream?${query}`),
      );
      expect(response.status).toBe(400);
    }
  });

  it("rejects invalid and oversized pinned model requests", async () => {
    for (const body of [
      JSON.stringify({ ids: ["invalid"] }),
      JSON.stringify({ ids: ["owner/name' OR 1=1"] }),
      JSON.stringify({ ids: Array(21).fill("owner/model") }),
      "x".repeat(8193),
    ]) {
      const response = await handlePublicUpstream(
        new Request("https://example.test/api/upstream?source=huggingface_pinned", {
          method: "POST",
          body,
        }),
      );
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    }
  });

  it("accepts valid model IDs and rejects wrong HTTP methods", async () => {
    const accepted = await handlePublicUpstream(
      new Request("https://example.test/api/upstream?source=huggingface_pinned", {
        method: "POST",
        body: JSON.stringify({ ids: ["owner/model-v1"] }),
      }),
    );
    expect(accepted.status).toBe(200);
    const rejected = await handlePublicUpstream(
      new Request("https://example.test/api/upstream?source=openrouter", { method: "POST" }),
    );
    expect(rejected.status).toBe(405);
  });
});
