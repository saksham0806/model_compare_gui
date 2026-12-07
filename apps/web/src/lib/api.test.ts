import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api.js";

describe("api client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("matches backend endpoints, encodings, and response envelopes", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/sync/status") {
        return new Response(JSON.stringify({ syncSources: [] }), { status: 200 });
      }
      if (url === "/api/sync" && init?.method === "POST") {
        return new Response(JSON.stringify({ status: [] }), { status: 200 });
      }
      if (url === "/api/hf-search?q=qwen+72b") {
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      if (url === "/api/custom-models/custom%2Fmy-model" && init?.method === "DELETE") {
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }
      if (
        url === "/api/score-overrides?modelId=openai%2Fgpt-5&metricKey=gpqa_diamond" &&
        init?.method === "DELETE"
      ) {
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }
      if (url === "/api/settings" && init?.method === "PUT") {
        return new Response(
          JSON.stringify({
            theme: "light",
            defaultShowSparse: true,
            hasAaApiKey: false,
            aaApiKeyMasked: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);

    expect(await api.getSyncStatus()).toEqual([]);
    expect(await api.triggerSync("epoch_ai")).toEqual([]);
    expect(await api.searchHf("qwen 72b")).toEqual([]);
    await api.deleteCustomModel("custom/my-model");
    await api.deleteScoreOverride("openai/gpt-5", "gpqa_diamond");
    const settings = await api.updateSettings({ theme: "light" });
    expect(settings.theme).toBe("light");

    await expect(api.getPools()).rejects.toBeInstanceOf(ApiError);
  });
});
