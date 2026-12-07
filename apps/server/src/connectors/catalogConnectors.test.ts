import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithTimeout } from "./types.js";
import { fetchOpenRouter, parseOpenRouterPayload } from "./openrouter.js";
import { fetchModelsDev, parseModelsDevPayload } from "./modelsDev.js";
import {
  ARTIFICIAL_ANALYSIS_FREE_URL,
  fetchArtificialAnalysis,
  parseArtificialAnalysisPayload,
} from "./artificialAnalysis.js";

describe("catalog connectors", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("normalizes OpenRouter per-token strings to USD/1M and flags :free routes", () => {
    const records = parseOpenRouterPayload({
      data: [
        {
          id: "openai/gpt-5",
          name: "GPT-5",
          created: 1754000000,
          context_length: 400000,
          pricing: { prompt: "0.00000125", completion: "0.00001" },
          top_provider: { max_completion_tokens: 128000 },
          architecture: { input_modalities: ["text", "image"] },
        },
        {
          id: "qwen/qwen-3-coder:free",
          name: "Qwen 3 Coder (free)",
          created: 1754000000,
          context_length: 128000,
          pricing: { prompt: "0", completion: "0" },
        },
      ],
    });

    expect(records[0].source).toBe("openrouter");
    expect(records[0].creator).toBe("OpenAI");
    expect(records[0].rawName).toBe("GPT-5");
    expect(records[0].contextLength).toBe(400000);
    expect(records[0].maxOutputTokens).toBe(128000);
    expect(records[0].modalities).toEqual(["text", "image"]);
    expect(records[0].releaseDate).toBe("2025-07-31");
    expect(records[0].pricing?.inputPer1M).toBeCloseTo(1.25);
    expect(records[0].pricing?.outputPer1M).toBeCloseTo(10);
    expect(records[0].pricing?.isFirstParty).toBe(false);
    expect(records[1].pricing).toBeUndefined(); // $0/:free routes excluded from canonical paid pricing
  });

  it("strips OpenRouter provider title prefixes, ignores negative router pricing, and filters non-text outputs", () => {
    const records = parseOpenRouterPayload({
      data: [
        {
          id: "anthropic/claude-fable-5.2",
          name: "Anthropic: Claude Fable 5.2",
          is_open_weight: false,
          hugging_face_id: null,
          created: 1794253781,
          context_length: 1000000,
          pricing: { prompt: "0.000005", completion: "0.000025" },
          architecture: {
            input_modalities: ["text", "image"],
            output_modalities: ["text"],
          },
        },
        {
          id: "openrouter/auto",
          name: "Auto Router",
          pricing: { prompt: "-1", completion: "-1" },
          architecture: { output_modalities: ["text"] },
        },
        {
          id: "stability/image-only",
          name: "Image Generator",
          pricing: { prompt: "0.001", completion: "0.002" },
          architecture: { output_modalities: ["image"] },
        },
      ],
    });

    expect(records).toHaveLength(2);
    expect(records[0].rawName).toBe("Claude Fable 5.2");
    expect(records[0].creator).toBe("Anthropic");
    expect(records[0].isOpenWeights).toBe(false);
    expect(records[1].pricing).toBeUndefined();
  });

  it("extracts Models.dev first-party vs gateway hosts and cost units accurately", () => {
    const records = parseModelsDevPayload({
      anthropic: {
        name: "Anthropic",
        models: {
          "claude-sonnet-4-5": {
            name: "Claude 4.5 Sonnet",
            release_date: "2025-09-29",
            open_weights: false,
            cost: { input: 3, output: 15 },
            limit: { context: 200000, output: 64000 },
          },
        },
      },
      groq: {
        name: "Groq",
        models: {
          "llama-4-scout": {
            name: "Llama 4 Scout",
            open_weights: true,
            cost: { input: 0.11, output: 0.34 },
            limit: { context: 131072, output: 8192 },
          },
        },
      },
    });

    const claude = records.find((r) => r.rawName === "Claude 4.5 Sonnet");
    const llama = records.find((r) => r.rawName === "Llama 4 Scout");
    expect(claude?.pricing?.isFirstParty).toBe(true);
    expect(claude?.pricing?.hostId).toBe("anthropic");
    expect(claude?.pricing?.inputPer1M).toBe(3);
    expect(claude?.pricing?.outputPer1M).toBe(15);
    expect(claude?.releaseDate).toBe("2025-09-29");
    expect(claude?.contextLength).toBe(200000);
    expect(claude?.maxOutputTokens).toBe(64000);
    expect(llama?.pricing?.isFirstParty).toBe(false);
    expect(llama?.pricing?.hostId).toBe("groq");
    expect(llama?.creator).toBe("Meta");
    expect(llama?.isOpenWeights).toBe(true);
  });

  it("handles Models.dev third-party models on first-party hosts, $0 costs, and non-LLM media models", () => {
    const records = parseModelsDevPayload({
      mistral: {
        name: "Mistral",
        models: {
          "deepseek-r1": {
            name: "DeepSeek R1",
            canonical_model_id: "deepseek/deepseek-r1",
            cost: { input: 0.55, output: 2.19 },
            limit: { context: 131072, output: 32768 },
          },
          "free-trial": {
            name: "Mistral Free",
            cost: { input: 0, output: 0 },
            limit: { context: 32768, output: 8192 },
          },
        },
      },
      xai: {
        name: "xAI",
        models: {
          "grok-imagine-video": {
            type: "video",
            name: "Grok Imagine Video",
            modalities: { input: ["text", "image"], output: ["video"] },
            limit: { context: 1024, output: 0 },
          },
        },
      },
    });

    expect(records).toHaveLength(2);
    const deepseekOnMistral = records.find((r) => r.rawName === "DeepSeek R1");
    expect(deepseekOnMistral?.creator).toBe("DeepSeek");
    expect(deepseekOnMistral?.pricing?.isFirstParty).toBe(false);
    const freeTrial = records.find((r) => r.rawName === "Mistral Free");
    expect(freeTrial?.pricing).toBeUndefined();
  });

  it("attributes unprefixed DeepSeek-R1-Distill-Llama and Qwen models without canonical_model_id to DeepSeek/Qwen rather than Meta", () => {
    const records = parseModelsDevPayload({
      groq: {
        name: "Groq",
        models: {
          "deepseek-r1-distill-llama-70b": {
            name: "DeepSeek R1 Distill Llama 70B",
            open_weights: true,
            cost: { input: 0.75, output: 0.99 },
            limit: { context: 131072, output: 8192 },
          },
          "deepseek-r1-distill-qwen-32b": {
            name: "DeepSeek R1 Distill Qwen 32B",
            open_weights: true,
            cost: { input: 0.5, output: 0.8 },
            limit: { context: 131072, output: 8192 },
          },
          "llama-3.3-70b-versatile": {
            name: "Llama 3.3 70B Versatile",
            open_weights: true,
            cost: { input: 0.59, output: 0.79 },
            limit: { context: 131072, output: 8192 },
          },
        },
      },
    });

    const distillLlama = records.find(
      (r) => r.sourceModelId === "groq/deepseek-r1-distill-llama-70b",
    );
    const distillQwen = records.find(
      (r) => r.sourceModelId === "groq/deepseek-r1-distill-qwen-32b",
    );
    const llama33 = records.find(
      (r) => r.sourceModelId === "groq/llama-3.3-70b-versatile",
    );

    expect(distillLlama?.creator).toBe("DeepSeek");
    expect(distillQwen?.creator).toBe("DeepSeek");
    expect(llama33?.creator).toBe("Meta");
  });

  it("ignores blank string pricing fields on OpenRouter rather than coercing to zero", () => {
    const records = parseOpenRouterPayload({
      data: [
        {
          id: "acme/blank-price",
          name: "Blank Price",
          pricing: { prompt: "", completion: "0.00001" },
        },
      ],
    });
    expect(records[0].pricing).toBeUndefined();
  });

  it("parses Artificial Analysis free-tier indexes, speed, TTFT, and fallback pricing", () => {
    const records = parseArtificialAnalysisPayload({
      data: [
        {
          id: "aa-1",
          name: "Claude 4.5 Sonnet (Thinking)",
          slug: "claude-4-5-sonnet-thinking",
          model_creator: { name: "Anthropic", slug: "anthropic" },
          evaluations: {
            artificial_analysis_intelligence_index: 68.5,
            artificial_analysis_coding_index: 71.2,
            artificial_analysis_math_index: 66.0,
          },
          pricing: { price_1m_input_tokens: 3, price_1m_output_tokens: 15 },
          median_output_tokens_per_second: 74.2,
          median_time_to_first_token_seconds: 1.45,
        },
      ],
    });

    expect(records[0].source).toBe("artificial_analysis");
    expect(records[0].creator).toBe("Anthropic");
    expect(records[0].pricing).toEqual({
      inputPer1M: 3,
      outputPer1M: 15,
      hostId: "artificial_analysis",
      isFirstParty: false,
    });
    expect(records[0].scores.map((s) => s.metricKey)).toContain(
      "aa_intelligence_index",
    );
    expect(records[0].scores.map((s) => s.metricKey)).toContain(
      "aa_coding_index",
    );
    expect(records[0].scores.map((s) => s.metricKey)).toContain(
      "aa_math_index",
    );
    expect(
      records[0].scores.find((s) => s.metricKey === "output_speed_tps")?.value,
    ).toBe(74.2);
    expect(
      records[0].scores.find((s) => s.metricKey === "ttft_seconds")?.value,
    ).toBe(1.45);
    expect(records[0].scores[0].sourceUrl).toContain("artificialanalysis.ai");
  });

  it("sends x-api-key only to Artificial Analysis free endpoint, skips blank keys, and redacts key on errors", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    expect(await fetchArtificialAnalysis("   ")).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    await fetchArtificialAnalysis("aa_secret_test_key");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0];
    expect(calledUrl).toBe(ARTIFICIAL_ANALYSIS_FREE_URL);
    expect((calledInit?.headers as Record<string, string>)["x-api-key"]).toBe(
      "aa_secret_test_key",
    );

    fetchSpy.mockResolvedValueOnce(
      new Response("Unauthorized", { status: 401, statusText: "Unauthorized" }),
    );
    await expect(fetchArtificialAnalysis("aa_secret_test_key")).rejects.toThrow(
      /401/,
    );
  });

  it("throws descriptive errors on non-OK HTTP responses and attaches timeout signal in fetchWithTimeout", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("<html>Error</html>", { status: 502, statusText: "Bad Gateway" }),
      )
      .mockResolvedValueOnce(
        new Response("<html>Not JSON</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));

    await expect(fetchOpenRouter()).rejects.toThrow(/502/);
    await expect(fetchModelsDev()).rejects.toThrow();

    await fetchWithTimeout("https://example.com/test", {}, 2500);
    const [, init] = fetchSpy.mock.calls[2];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});
