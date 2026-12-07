import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync, strToU8 } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EPOCH_ATTRIBUTION_URL,
  EPOCH_BENCHMARK_ZIP_URL,
  fetchEpochAi,
  parseEpochAiZipOrCsv,
} from "./epochAi.js";
import {
  LIVEBENCH_ATTRIBUTION_URL,
  fetchLiveBench,
  parseLiveBenchPayload,
} from "./liveBench.js";
import {
  HF_DATASETS_SERVER_URL,
  fetchHuggingFaceByIds,
  fetchHuggingFaceTopSlice,
  parseHuggingFaceRows,
  searchHuggingFace,
} from "./huggingFace.js";

const FIXTURES_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
);

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES_DIR, name), "utf8");
}

describe("benchmark connectors", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("Epoch AI connector", () => {
    it("parses zipped benchmark CSVs with model_metadata, run dates, scaling, and CC-BY link", () => {
      const zipBytes = zipSync({
        "gpqa_diamond.csv": strToU8(readFixture("epochAi-gpqa-diamond.csv")),
        "swe_bench_verified.csv": strToU8(
          readFixture("epochAi-swe-bench-verified.csv"),
        ),
        "frontiermath.csv": strToU8(readFixture("epochAi-frontiermath.csv")),
        "model_metadata.csv": strToU8(readFixture("epochAi-model-metadata.csv")),
      });

      const records = parseEpochAiZipOrCsv(zipBytes);
      expect(records.length).toBeGreaterThanOrEqual(10);

      const glm54 = records.find((r) => r.sourceModelId === "glm-5.4_max");
      expect(glm54).toBeDefined();
      expect(glm54?.source).toBe("epoch_ai");
      expect(glm54?.rawName).toBe("GLM-5.4 (max)");
      expect(glm54?.creator).toBe("Zhipu AI");
      expect(glm54?.isOpenWeights).toBe(false);
      expect(glm54?.releaseDate).toBe("2026-11-23");
      const gpqaScore = glm54?.scores.find(
        (s) => s.metricKey === "gpqa_diamond",
      );
      expect(gpqaScore?.value).toBeCloseTo(90.5303, 3);
      expect(gpqaScore?.unit).toBe("%");
      expect(gpqaScore?.evaluatedAt).toBe("2026-12-03");
      expect(gpqaScore?.sourceUrl).toBe(EPOCH_ATTRIBUTION_URL);

      const qwen38 = records.find(
        (r) => r.sourceModelId === "qwen3.8-27b_xhigh",
      );
      expect(qwen38?.isOpenWeights).toBe(true);
      expect(qwen38?.creator).toBe("Alibaba");

      const qwen36Max = records.find(
        (r) => r.sourceModelId === "qwen3.6-max-preview",
      );
      expect(
        qwen36Max?.scores.find((s) => s.metricKey === "swe_bench_verified")
          ?.value,
      ).toBeCloseTo(76.6529, 3);
      expect(
        qwen36Max?.scores.find((s) => s.metricKey === "frontier_math")?.value,
      ).toBeCloseTo(23.1034, 3);
    });

    it("parses a standalone CSV string when filename is provided", () => {
      const csvText = readFixture("epochAi-swe-bench-verified.csv");
      const records = parseEpochAiZipOrCsv(csvText, {
        filename: "swe_bench_verified.csv",
      });

      const glm52 = records.find((r) => r.sourceModelId === "glm-5.2_max");
      expect(glm52).toBeDefined();
      expect(glm52?.scores).toEqual([
        {
          metricKey: "swe_bench_verified",
          value: 78.7,
          unit: "%",
          evaluatedAt: "2026-06-25",
          sourceUrl: EPOCH_ATTRIBUTION_URL,
        },
      ]);
    });

    it("falls back to model_metadata.csv date when CSV Release date cell is empty", () => {
      const benchmarkCsv = [
        "Model version,Best score (across scorers),Release date,Organization,Started at",
        "glm-5.4_max,0.905,,Z.ai (Zhipu AI),2026-12-03T16:41:52.000Z",
      ].join("\n");

      const records = parseEpochAiZipOrCsv({
        "gpqa_diamond.csv": benchmarkCsv,
        "model_metadata.csv": readFixture("epochAi-model-metadata.csv"),
      });

      expect(records).toHaveLength(1);
      expect(records[0].releaseDate).toBe("2026-11-23");
    });

    it("enforces a single shared timeout budget across Epoch AI 404 discovery fallback", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
        return new Promise<Response>((resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          const timer = setTimeout(() => {
            resolve(new Response("Not Found", { status: 404, statusText: "Not Found" }));
          }, 30);
          signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(signal.reason);
            },
            { once: true },
          );
        });
      });

      await expect(fetchEpochAi(45)).rejects.toThrow(/abort|timeout/i);
    });

    it("throws descriptive error when Epoch AI returns HTTP failure", async () => {
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response("Server Error", { status: 500, statusText: "Error" }),
        );

      await expect(fetchEpochAi()).rejects.toThrow(/500/);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        EPOCH_BENCHMARK_ZIP_URL,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  describe("LiveBench connector", () => {
    it("parses LiveBench v1 CSV + categories, extracting all category averages and preserving thinking/effort suffixes", () => {
      const csvText = readFixture("livebench-v1-table.csv");
      const categories = JSON.parse(
        readFixture("livebench-v1-categories.json"),
      ) as Record<string, string[]>;

      const records = parseLiveBenchPayload({
        csvText,
        categories,
        evaluatedAt: "2026-06-25",
      });

      expect(records).toHaveLength(7);

      const thinking = records.find(
        (r) =>
          r.sourceModelId ===
          "claude-opus-4-5-20251101-thinking-64k-high-effort",
      );
      expect(thinking).toBeDefined();
      expect(thinking?.source).toBe("livebench");
      expect(thinking?.creator).toBe("Anthropic");
      expect(thinking?.rawName).toBe(
        "claude-opus-4-5-20251101-thinking-64k-high-effort",
      );

      const metricKeys = thinking?.scores.map((s) => s.metricKey) ?? [];
      expect(metricKeys).toEqual(
        expect.arrayContaining([
          "livebench_global",
          "livebench_reasoning",
          "livebench_coding",
          "livebench_agentic_coding",
          "livebench_math",
          "livebench_data",
          "livebench_language",
          "livebench_if",
        ]),
      );
      // Reasoning columns: (78.846 + 77.5 + 96.0 + 68.0) / 4 = 80.0865
      expect(
        thinking?.scores.find((s) => s.metricKey === "livebench_reasoning")
          ?.value,
      ).toBeCloseTo(80.0865, 3);
      // Coding columns: (78.873 + 80.435) / 2 = 79.654
      expect(
        thinking?.scores.find((s) => s.metricKey === "livebench_coding")?.value,
      ).toBeCloseTo(79.654, 3);
      expect(thinking?.scores[0].evaluatedAt).toBe("2026-06-25");
      expect(thinking?.scores[0].sourceUrl).toBe(LIVEBENCH_ATTRIBUTION_URL);

      const opus55Max = records.find(
        (r) => r.sourceModelId === "claude-opus-5-5-max-effort",
      );
      const opus55Xhigh = records.find(
        (r) => r.sourceModelId === "claude-opus-5-5-xhigh-effort",
      );
      expect(opus55Max?.rawName).toContain("max-effort");
      expect(opus55Xhigh?.rawName).toContain("xhigh-effort");
      expect(opus55Max?.sourceModelId).not.toBe(opus55Xhigh?.sourceModelId);
    });

    it("parses LiveBench v2 suite CSV + weighted categories", () => {
      const csvText = readFixture("livebench-v2-table.csv");
      const categories = JSON.parse(
        readFixture("livebench-v2-categories.json"),
      ) as Record<string, unknown>;

      const records = parseLiveBenchPayload({
        csvText,
        categories,
        evaluatedAt: "2026-11-06",
      });

      const fable = records.find((r) => r.sourceModelId === "claude-fable-5.2");
      expect(fable).toBeDefined();
      expect(fable?.creator).toBe("Anthropic");
      expect(
        fable?.scores.find((s) => s.metricKey === "livebench_long_agentic")
          ?.value,
      ).toBeCloseTo(82.9, 2);
      expect(
        fable?.scores.find((s) => s.metricKey === "livebench_reasoning")?.value,
      ).toBeCloseTo(88.8, 2);
      // Weighted global: (82.9*2 + 88.8*1 + 79.2*1.5 + 86.9*1 + 81.5*1 + 94.5*1 + 85.1*1.5) / 9 = 84.8833...
      expect(
        fable?.scores.find((s) => s.metricKey === "livebench_global")?.value,
      ).toBeCloseTo(84.8833, 3);
    });

    it("discovers v1 and v2 releases via livebench.ai and merges overlapping models", async () => {
      const v1Csv = readFixture("livebench-v1-table.csv");
      const v1Cat = readFixture("livebench-v1-categories.json");
      const v2Csv = readFixture("livebench-v2-table.csv");
      const v2Cat = readFixture("livebench-v2-categories.json");

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url === "https://livebench.ai") {
          return new Response(
            '<script src="./static/js/main.test123.js"></script>',
            { status: 200 },
          );
        }
        if (url === "https://livebench.ai/static/js/main.test123.js") {
          return new Response(
            'const Yt=["20261106"],r=["2024-06-24","2026-06-25"];',
            { status: 200 },
          );
        }
        if (url.endsWith("/data/20261106/table.csv")) {
          return new Response(v2Csv, { status: 200 });
        }
        if (url.endsWith("/data/20261106/categories.json")) {
          return new Response(v2Cat, { status: 200 });
        }
        if (url.endsWith("/v1/table_2026_06_25.csv")) {
          return new Response(v1Csv, { status: 200 });
        }
        if (url.endsWith("/v1/categories_2026_06_25.json")) {
          return new Response(v1Cat, { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      });

      const records = await fetchLiveBench();
      // 7 in v1 + 7 in v2 with qwen3.8-max overlapping = 13 unique models
      expect(records).toHaveLength(13);

      const qwen38 = records.find((r) => r.sourceModelId === "qwen3.8-max");
      expect(qwen38).toBeDefined();
      // Preserves v1-only Math & IF scores while updating shared Global to newer v2 (2026-11-06)
      expect(
        qwen38?.scores.find((s) => s.metricKey === "livebench_math")?.evaluatedAt,
      ).toBe("2026-06-25");
      expect(
        qwen38?.scores.find((s) => s.metricKey === "livebench_if")?.value,
      ).toBeGreaterThan(70);
      expect(
        qwen38?.scores.find((s) => s.metricKey === "livebench_long_agentic")
          ?.value,
      ).toBe(26.6);
      expect(
        qwen38?.scores.find((s) => s.metricKey === "livebench_global")
          ?.evaluatedAt,
      ).toBe("2026-11-06");
    });

    it("discovers renamed minified v2 date arrays in LiveBench JS bundle without relying on Yt", async () => {
      const v1Csv = readFixture("livebench-v1-table.csv");
      const v1Cat = readFixture("livebench-v1-categories.json");
      const v2Csv = readFixture("livebench-v2-table.csv");
      const v2Cat = readFixture("livebench-v2-categories.json");
      const requestedUrls: string[] = [];

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url === "https://livebench.ai") {
          return new Response(
            '<script src="./static/js/main.renamed99.js"></script>',
            { status: 200 },
          );
        }
        if (url === "https://livebench.ai/static/js/main.renamed99.js") {
          return new Response(
            'const Zt=["20261201","20261215"],Wu=["2024-06-24","2026-08-01"];',
            { status: 200 },
          );
        }
        if (url.endsWith("/data/20261215/table.csv")) {
          return new Response(v2Csv, { status: 200 });
        }
        if (url.endsWith("/data/20261215/categories.json")) {
          return new Response(v2Cat, { status: 200 });
        }
        if (url.endsWith("/v1/table_2026_08_01.csv")) {
          return new Response(v1Csv, { status: 200 });
        }
        if (url.endsWith("/v1/categories_2026_08_01.json")) {
          return new Response(v1Cat, { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      });

      const records = await fetchLiveBench();
      expect(records).toHaveLength(13);
      expect(requestedUrls).toContain(
        "https://livebench.ai/data/20261215/table.csv",
      );
      expect(requestedUrls).toContain(
        "https://livebench.ai/v1/table_2026_08_01.csv",
      );
      const fable = records.find((r) => r.sourceModelId === "claude-fable-5.2");
      expect(fable?.scores[0].evaluatedAt).toBe("2026-12-15");
    });

    it("enforces a single shared timeout budget across LiveBench discovery and dataset fetches", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        const url = String(input);
        return new Promise<Response>((resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          const timer = setTimeout(() => {
            if (url === "https://livebench.ai") {
              resolve(
                new Response('<script src="./static/js/main.slow.js"></script>', {
                  status: 200,
                }),
              );
            } else {
              resolve(new Response("const a=1;", { status: 200 }));
            }
          }, 30);
          signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(signal.reason);
            },
            { once: true },
          );
        });
      });

      await expect(fetchLiveBench(45)).rejects.toThrow(/abort|timeout/i);
    });

    it("throws when LiveBench upstream returns non-OK HTTP responses", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("Bad Gateway", { status: 502, statusText: "Bad Gateway" }),
      );

      await expect(fetchLiveBench()).rejects.toThrow(/LiveBench|502/i);
    });
  });

  describe("Hugging Face connector", () => {
    it("parses Open LLM Leaderboard rows extracting benchmarks, Params (B), license, open-weights, and fullname HF ID", () => {
      const payload = JSON.parse(readFixture("huggingface-rows.json"));
      const records = parseHuggingFaceRows(payload);

      expect(records).toHaveLength(6);

      const qwen = records.find(
        (r) => r.hfRepoId === "Qwen/Qwen2.5-72B-Instruct",
      );
      expect(qwen).toBeDefined();
      expect(qwen?.source).toBe("huggingface");
      expect(qwen?.sourceModelId).toBe("Qwen/Qwen2.5-72B-Instruct");
      expect(qwen?.hfRepoId).toBe("Qwen/Qwen2.5-72B-Instruct");
      expect(qwen?.rawName).toBe("Qwen2.5-72B-Instruct");
      expect(qwen?.creator).toBe("Qwen");
      expect(qwen?.isOpenWeights).toBe(true);
      expect(qwen?.parameterCount).toBeCloseTo(72.706, 3);
      expect(qwen?.license).toBe("other");
      expect(qwen?.releaseDate).toBe("2024-09-16");

      const scoreMap = new Map(qwen?.scores.map((s) => [s.metricKey, s.value]));
      expect(scoreMap.get("mmlu_pro")).toBeCloseTo(51.398, 2);
      expect(scoreMap.get("gpqa")).toBeCloseTo(16.667, 2);
      expect(scoreMap.get("math_lvl_5")).toBeCloseTo(59.819, 2);
      expect(scoreMap.get("ifeval")).toBeCloseTo(86.384, 2);
      expect(scoreMap.get("bbh")).toBeCloseTo(61.873, 2);
      expect(scoreMap.get("musr")).toBeCloseTo(11.742, 2);
      expect(scoreMap.get("hf_average")).toBeCloseTo(47.98, 2);

      const nous = records.find(
        (r) => r.hfRepoId === "NousResearch/DeepHermes-3-Mistral-24B-Preview",
      );
      expect(nous?.creator).toBe("NousResearch");
      expect(nous?.license).toBe("apache-2.0");
    });

    it("handles alternative Params (B) / #Params / MuSR / Type keys and deduplicates precisions", () => {
      const records = parseHuggingFaceRows({
        rows: [
          {
            row: {
              fullname: "acme/TinyModel-7B",
              Precision: "4bit",
              Type: "💬 chat models",
              "Params (B)": 7.1,
              "MMLU-Pro": 42.5,
              GPQA: 18.1,
              "MATH Lvl 5": 20.0,
              IFEval: 55.0,
              BBH: 40.0,
              MuSR: 12.0,
              Average: 31.2,
              "Hub License": "mit",
            },
          },
          {
            row: {
              fullname: "acme/TinyModel-7B",
              Precision: "bfloat16",
              Type: "💬 chat models",
              "#Params": 7.2,
              "MMLU-Pro": 44.0,
              GPQA: 19.0,
              "MATH Lvl 5": 21.0,
              IFEval: 56.0,
              BBH: 41.0,
              MuSR: 13.0,
              Average: 32.3,
              "Hub License": "mit",
            },
          },
          {
            row: {
              fullname: "acme/FlaggedModel",
              Flagged: true,
              Average: 99.9,
            },
          },
        ],
      });

      expect(records).toHaveLength(1);
      expect(records[0].parameterCount).toBe(7.2);
      expect(records[0].scores.find((s) => s.metricKey === "hf_average")?.value).toBe(32.3);
    });

    it("fetches 3 paginated chunks on startup and issues expected /search and /filter query parameters", async () => {
      const fixturePayload = JSON.parse(readFixture("huggingface-rows.json"));
      const qwenRow = fixturePayload.rows[5];

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (input) => {
          const url = new URL(String(input));
          if (url.pathname === "/filter") {
            const offset = Number(url.searchParams.get("offset"));
            const where = url.searchParams.get("where") ?? "";
            if (where.includes("Official Providers")) {
              // Simulate full 100-row pages so all 3 chunks (0, 100, 200) are requested
              const fillerRows = Array.from({ length: 100 }, (_, i) => ({
                row: {
                  ...qwenRow.row,
                  fullname: `org/model-${offset + i}`,
                },
              }));
              return new Response(
                JSON.stringify({ rows: fillerRows, num_rows_total: 470 }),
                { status: 200, headers: { "content-type": "application/json" } },
              );
            }
            return new Response(JSON.stringify({ rows: [qwenRow] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.pathname === "/search") {
            return new Response(JSON.stringify({ rows: [qwenRow] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("Not Found", { status: 404 });
        });

      const slice = await fetchHuggingFaceTopSlice(300);
      expect(slice).toHaveLength(300);
      expect(fetchSpy).toHaveBeenCalledTimes(3);

      const offsets = fetchSpy.mock.calls.map((call) =>
        new URL(String(call[0])).searchParams.get("offset"),
      );
      expect(offsets).toEqual(["0", "100", "200"]);
      for (const call of fetchSpy.mock.calls) {
        const u = new URL(String(call[0]));
        expect(u.origin).toBe(HF_DATASETS_SERVER_URL);
        expect(u.pathname).toBe("/filter");
        expect(u.searchParams.get("dataset")).toBe(
          "open-llm-leaderboard/contents",
        );
        expect(u.searchParams.get("length")).toBe("100");
        expect(u.searchParams.get("where")).toContain("Official Providers");
      }

      fetchSpy.mockClear();

      expect(await searchHuggingFace("   ")).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();

      const searchResults = await searchHuggingFace("Qwen2.5 72B");
      expect(searchResults).toHaveLength(1);
      const searchUrl = new URL(String(fetchSpy.mock.calls[0][0]));
      expect(searchUrl.pathname).toBe("/search");
      expect(searchUrl.searchParams.get("dataset")).toBe(
        "open-llm-leaderboard/contents",
      );
      expect(searchUrl.searchParams.get("config")).toBe("default");
      expect(searchUrl.searchParams.get("split")).toBe("train");
      expect(searchUrl.searchParams.get("query")).toBe("Qwen2.5 72B");

      fetchSpy.mockClear();

      expect(await fetchHuggingFaceByIds([])).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();

      const pinnedResults = await fetchHuggingFaceByIds([
        "Qwen/Qwen2.5-72B-Instruct",
        "01-ai/Yi-1.5-34B",
      ]);
      expect(pinnedResults).toHaveLength(1);
      const filterUrl = new URL(String(fetchSpy.mock.calls[0][0]));
      expect(filterUrl.pathname).toBe("/filter");
      expect(filterUrl.searchParams.get("dataset")).toBe(
        "open-llm-leaderboard/contents",
      );
      expect(filterUrl.searchParams.get("where")).toContain(
        "Qwen/Qwen2.5-72B-Instruct",
      );
      expect(filterUrl.searchParams.get("where")).toContain(
        "01-ai/Yi-1.5-34B",
      );
    });

    it("enforces a single shared timeout budget across paginated Hugging Face slice requests", async () => {
      const fixturePayload = JSON.parse(readFixture("huggingface-rows.json"));
      const qwenRow = fixturePayload.rows[5];
      let callCount = 0;

      vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        callCount += 1;
        const offset = Number(new URL(String(input)).searchParams.get("offset"));
        return new Promise<Response>((resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          const timer = setTimeout(() => {
            const fillerRows = Array.from({ length: 100 }, (_, i) => ({
              row: {
                ...qwenRow.row,
                fullname: `org/model-${offset + i}`,
              },
            }));
            resolve(
              new Response(
                JSON.stringify({ rows: fillerRows, num_rows_total: 470 }),
                { status: 200, headers: { "content-type": "application/json" } },
              ),
            );
          }, 25);
          signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(signal.reason);
            },
            { once: true },
          );
        });
      });

      await expect(fetchHuggingFaceTopSlice(300, 40)).rejects.toThrow(
        /abort|timeout/i,
      );
      expect(callCount).toBeLessThan(3);
    });

    it("throws on Hugging Face payload.error even when rows array is present across parse, slice, search, and by-id fetches", async () => {
      expect(() =>
        parseHuggingFaceRows({ error: "Upstream rate limit", rows: [] }),
      ).toThrow(/Upstream rate limit/);

      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ error: "Slice filter rebuilding", rows: [] }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ error: "Pinned lookup locked", rows: [] }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ error: "Search temporarily unavailable", rows: [] }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );

      await expect(fetchHuggingFaceTopSlice(100)).rejects.toThrow(
        /Slice filter rebuilding/,
      );
      await expect(
        fetchHuggingFaceByIds(["Qwen/Qwen2.5-72B-Instruct"]),
      ).rejects.toThrow(/Pinned lookup locked/);
      await expect(searchHuggingFace("qwen")).rejects.toThrow(
        /Search temporarily unavailable/,
      );
    });

    it("requests HF_PAGE_SIZE (100) in fetchHuggingFaceByIds so small pinned batches with >4 precision runs are not truncated", async () => {
      const makeRunRow = (precision: string, weightType: string, avg: number) => ({
        row: {
          fullname: "acme/MultiRun-7B",
          Precision: precision,
          "Weight type": weightType,
          Type: "💬 chat models",
          "MMLU-PRO": avg,
          Average: avg,
        },
      });
      const allRuns = [
        makeRunRow("4bit", "Delta", 20),
        makeRunRow("8bit", "Delta", 25),
        makeRunRow("float16", "Original", 30),
        makeRunRow("float32", "Original", 35),
        makeRunRow("bfloat16", "Original", 45),
      ];

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (input) => {
          const url = new URL(String(input));
          const requestedLength = Number(url.searchParams.get("length") ?? 0);
          return new Response(
            JSON.stringify({ rows: allRuns.slice(0, requestedLength) }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        });

      const records = await fetchHuggingFaceByIds(["acme/MultiRun-7B"]);
      const requestedUrl = new URL(String(fetchSpy.mock.calls[0][0]));
      expect(requestedUrl.searchParams.get("length")).toBe("100");
      expect(records).toHaveLength(1);
      expect(
        records[0].scores.find((s) => s.metricKey === "hf_average")?.value,
      ).toBe(45);
    });
  });
});
