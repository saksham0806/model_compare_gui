import { unzipSync } from "fflate";
import { parse } from "csv-parse/sync";
import {
  createTimeoutBudget,
  fetchBytesWithTimeout,
  fetchTextWithTimeout,
  normalizeCreatorName,
  normalizeIsoDate,
  type RawModelRecord,
  type RawModelScore,
  type TimeoutBudget,
  toNonNegativeFinite,
} from "./types.js";

export const EPOCH_USE_THIS_DATA_URL = "https://epoch.ai/benchmarks/use-this-data";
export const EPOCH_BENCHMARK_ZIP_URL = "https://epoch.ai/data/benchmark_data.zip";
export const EPOCH_ATTRIBUTION_URL = "https://epoch.ai/benchmarks";

interface EpochBenchmarkSpec {
  metricKey: string;
  scoreColumns: readonly string[];
  alreadyPercent?: boolean;
}

const EPOCH_BENCHMARK_SPECS: Record<string, EpochBenchmarkSpec> = {
  "swe_bench_verified.csv": {
    metricKey: "swe_bench_verified",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "gpqa_diamond.csv": {
    metricKey: "gpqa_diamond",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "frontiermath.csv": {
    metricKey: "frontier_math",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "frontiermath_tiers_1_3_v2.csv": {
    metricKey: "frontier_math_v2",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "frontiermath_tier_4.csv": {
    metricKey: "frontier_math_tier_4",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "frontiermath_tier_4_v2.csv": {
    metricKey: "frontier_math_tier_4_v2",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "frontiermath_erdos.csv": {
    metricKey: "frontier_math_erdos",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "otis_mock_aime_2024_2025.csv": {
    metricKey: "aime_2025",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "math_level_5.csv": {
    metricKey: "math_lvl_5",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "hle_external.csv": {
    metricKey: "humanitys_last_exam",
    scoreColumns: ["Accuracy"],
  },
  "simpleqa_verified.csv": {
    metricKey: "simpleqa_verified",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "chess_puzzles.csv": {
    metricKey: "chess_puzzles",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "ebr_bench.csv": {
    metricKey: "ebr_bench",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "mystery_game_puzzles.csv": {
    metricKey: "mystery_game_puzzles",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "mirrorcode.csv": {
    metricKey: "mirrorcode",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "furniture_assembly.csv": {
    metricKey: "furniture_assembly",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "spireclimb.csv": {
    metricKey: "spireclimb",
    scoreColumns: ["Best score (across scorers)", "mean_score"],
  },
  "aider_polyglot_external.csv": {
    metricKey: "aider_polyglot",
    scoreColumns: ["Percent correct"],
    alreadyPercent: true,
  },
  "terminalbench_external.csv": {
    metricKey: "terminal_bench",
    scoreColumns: ["Accuracy mean"],
  },
  "arc_agi_external.csv": {
    metricKey: "arc_agi",
    scoreColumns: ["Score"],
  },
  "arc_agi_2_external.csv": {
    metricKey: "arc_agi_2",
    scoreColumns: ["Score"],
  },
  "simplebench_external.csv": {
    metricKey: "simplebench",
    scoreColumns: ["Score (AVG@5)"],
  },
  "frontierswe_external.csv": {
    metricKey: "frontier_swe",
    scoreColumns: ["Score"],
  },
  "frontiercode_external.csv": {
    metricKey: "frontier_code",
    scoreColumns: ["Main score"],
  },
  "os_world_external.csv": {
    metricKey: "os_world",
    scoreColumns: ["Score"],
    alreadyPercent: true,
  },
  "osworld_2_external.csv": {
    metricKey: "os_world_2",
    scoreColumns: ["Binary accuracy"],
  },
  "weirdml_external.csv": {
    metricKey: "weirdml",
    scoreColumns: ["Accuracy"],
  },
  "weirdml_v3_external.csv": {
    metricKey: "weirdml_v3",
    scoreColumns: ["Max performance"],
  },
  "balrog_external.csv": {
    metricKey: "balrog",
    scoreColumns: ["Average progress"],
  },
  "cybench_external.csv": {
    metricKey: "cybench",
    scoreColumns: ["Unguided % Solved"],
  },
  "gdpval_external.csv": {
    metricKey: "gdpval",
    scoreColumns: ["Win Rate (%)"],
  },
  "critpt_external.csv": {
    metricKey: "critpt",
    scoreColumns: ["Accuracy"],
  },
  "fictionlivebench_external.csv": {
    metricKey: "fiction_livebench",
    scoreColumns: ["16k token score", "120k token score"],
  },
  "deepresearchbench_external.csv": {
    metricKey: "deepresearch_bench",
    scoreColumns: ["Average score"],
  },
  "cursorbench_external.csv": {
    metricKey: "cursorbench",
    scoreColumns: ["Score"],
  },
  "scicode_external.csv": {
    metricKey: "scicode",
    scoreColumns: ["Score"],
  },
  "apex_agents_external.csv": {
    metricKey: "apex_agents",
    scoreColumns: ["Pass@1 score"],
  },
  "exploitbench_external.csv": {
    metricKey: "exploitbench",
    scoreColumns: ["Mean capability"],
  },
  "posttrainbench_external.csv": {
    metricKey: "posttrainbench",
    scoreColumns: ["Average (%)"],
  },
  "rli_external.csv": {
    metricKey: "remote_labor_index",
    scoreColumns: ["Score"],
  },
  "cl_bench_external.csv": {
    metricKey: "cl_bench",
    scoreColumns: ["Overall"],
  },
  "cl_bench_life_external.csv": {
    metricKey: "cl_bench_life",
    scoreColumns: ["Overall"],
  },
  "proofbench_external.csv": {
    metricKey: "proofbench",
    scoreColumns: ["Accuracy"],
  },
  "dtbench_external.csv": {
    metricKey: "dtbench",
    scoreColumns: ["Accuracy"],
  },
  "surface_evolver_bench_external.csv": {
    metricKey: "surface_evolver_bench",
    scoreColumns: ["Mean score"],
  },
  "gso_external.csv": {
    metricKey: "gso_bench",
    scoreColumns: ["Score OPT@1"],
  },
  "deepswe_external.csv": {
    metricKey: "deepswe",
    scoreColumns: ["Pass@1"],
  },
  "blueprint_bench_2_external.csv": {
    metricKey: "blueprint_bench_2",
    scoreColumns: ["Score"],
  },
  "enigma_eval_external.csv": {
    metricKey: "enigma_eval",
    scoreColumns: ["Accuracy"],
  },
  "cad_eval_external.csv": {
    metricKey: "cad_eval",
    scoreColumns: ["Overall pass (%)"],
  },
  "vpct_external.csv": {
    metricKey: "vpct",
    scoreColumns: ["Correct"],
  },
  "geobench_external.csv": {
    metricKey: "geobench",
    scoreColumns: ["ACW Country %"],
  },
  "gbaeval_external.csv": {
    metricKey: "gbaeval",
    scoreColumns: ["Overall score"],
  },
  "the_agent_company_external.csv": {
    metricKey: "the_agent_company",
    scoreColumns: ["% Resolved", "% Score"],
  },
};

const SKIP_DYNAMIC_FILES = new Set([
  "benchmark_metadata.csv",
  "model_metadata.csv",
  "live_bench_external.csv",
  "metr_time_horizons_external.csv",
  "webdev_arena_external.csv",
  "ale_bench_external.csv",
  "algotune_external.csv",
  "vending_bench_2_external.csv",
  "lech_mazur_writing_external.csv",
  "forecastbench_external.csv",
  "gsm8k_external.csv",
  "mmlu_external.csv",
  "hella_swag_external.csv",
  "piqa_external.csv",
  "wino_grande_external.csv",
  "trivia_qa_external.csv",
  "open_book_qa_external.csv",
  "lambada_external.csv",
  "bool_q_external.csv",
  "superglue_external.csv",
  "science_qa_external.csv",
  "adversarial_nli_external.csv",
  "arc_ai2_external.csv",
  "common_sense_qa_2_external.csv",
  "bbh_external.csv",
  "spireclimb_sts1_a20_heart.csv",
  "spireclimb_sts2_a10.csv",
  "lmca_external.csv",
  "mindcube_external.csv",
  "spatialviz_bench_external.csv",
  "btf3_external.csv",
  "gdp_pdf_external.csv",
]);

interface ModelMetaEntry {
  displayName?: string;
  organization?: string;
  date?: string;
  isOpenWeights?: boolean;
}

interface BenchmarkMetaEntry {
  scoreColumn: string;
  alreadyPercent: boolean;
}

const EVAL_DATE_COLUMNS = [
  "Started at",
  "Date of evaluation",
  "Evaluation date",
  "Run date",
  "Last updated",
  "Date added",
  "Date",
] as const;

function parseCsvRecords(csvText: string): Array<Record<string, string>> {
  const trimmed = csvText.trim();
  if (!trimmed || trimmed.startsWith("<")) {
    return [];
  }
  return parse(trimmed, {
    columns: true,
    skip_empty_lines: true,
    relax_quotes: true,
    bom: true,
  }) as Array<Record<string, string>>;
}

function parseAccessibility(value: string | undefined): boolean | undefined {
  if (!value) {
    return undefined;
  }
  const lower = value.trim().toLowerCase();
  if (!lower) {
    return undefined;
  }
  if (lower.startsWith("open weights")) {
    return true;
  }
  if (lower.startsWith("api access") || lower.startsWith("hosted access")) {
    return false;
  }
  return undefined;
}

function normalizeEpochCreator(rawOrg: string | undefined): string {
  if (!rawOrg) {
    return "Unknown";
  }
  const primary = rawOrg.split(",")[0]?.trim() ?? "";
  return normalizeCreatorName(primary);
}

function formatEpochRawName(
  modelVersion: string,
  displayName?: string,
  rowName?: string,
): string {
  const candidate = (displayName || rowName || "").trim();
  if (!candidate) {
    return modelVersion;
  }
  const suffixMatch = modelVersion.match(
    /_(xhigh|high|medium|low|max|thinking|nothinking)$/i,
  );
  if (suffixMatch) {
    const effort = suffixMatch[1].toLowerCase();
    const hasEffort = new RegExp(`\\b${effort}\\b`, "i").test(candidate);
    if (!hasEffort) {
      return `${candidate} (${effort})`;
    }
  }
  return candidate;
}

function roundPct(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function slugifyBenchmarkFile(fileName: string): string {
  return fileName
    .replace(/^.*\//, "")
    .replace(/_external\.csv$/i, "")
    .replace(/\.csv$/i, "")
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

function buildModelMetadataMap(
  csvText: string | undefined,
): Map<string, ModelMetaEntry> {
  const map = new Map<string, ModelMetaEntry>();
  if (!csvText) {
    return map;
  }
  for (const row of parseCsvRecords(csvText)) {
    const version = (row.model_version ?? "").trim();
    if (!version) {
      continue;
    }
    const isOpenWeights = parseAccessibility(row.accessibility);
    map.set(version, {
      ...(row.display_name?.trim()
        ? { displayName: row.display_name.trim() }
        : {}),
      ...(row.organization?.trim()
        ? { organization: row.organization.trim() }
        : {}),
      ...(normalizeIsoDate(row.date) ? { date: normalizeIsoDate(row.date) } : {}),
      ...(isOpenWeights !== undefined ? { isOpenWeights } : {}),
    });
  }
  return map;
}

function buildBenchmarkMetadataMap(
  csvText: string | undefined,
): Map<string, BenchmarkMetaEntry> {
  const map = new Map<string, BenchmarkMetaEntry>();
  if (!csvText) {
    return map;
  }
  for (const row of parseCsvRecords(csvText)) {
    const sourceFile = (row.source_file ?? "").trim();
    const scoreColumn = (row.score_column ?? "").trim();
    const scale = Number(row.scale);
    if (!sourceFile || !scoreColumn || !Number.isFinite(scale)) {
      continue;
    }
    if (scale !== 1 && scale !== 0.01) {
      continue;
    }
    map.set(sourceFile, {
      scoreColumn,
      alreadyPercent: scale === 0.01,
    });
  }
  return map;
}

function resolveBenchmarkSpec(
  fileName: string,
  benchmarkMeta: Map<string, BenchmarkMetaEntry>,
): EpochBenchmarkSpec | undefined {
  const baseName = fileName.replace(/^.*\//, "");
  if (EPOCH_BENCHMARK_SPECS[baseName]) {
    return EPOCH_BENCHMARK_SPECS[baseName];
  }
  if (SKIP_DYNAMIC_FILES.has(baseName) || baseName.includes("/")) {
    return undefined;
  }
  const meta = benchmarkMeta.get(baseName);
  if (meta) {
    return {
      metricKey: slugifyBenchmarkFile(baseName),
      scoreColumns: [meta.scoreColumn],
      alreadyPercent: meta.alreadyPercent,
    };
  }
  if (!baseName.endsWith("_external.csv")) {
    return {
      metricKey: slugifyBenchmarkFile(baseName),
      scoreColumns: ["Best score (across scorers)", "mean_score"],
    };
  }
  return undefined;
}

function extractEvaluationDate(row: Record<string, string>): string | undefined {
  for (const col of EVAL_DATE_COLUMNS) {
    const iso = normalizeIsoDate(row[col]);
    if (iso) {
      return iso;
    }
  }
  return undefined;
}

function extractNumericScore(
  row: Record<string, string>,
  spec: EpochBenchmarkSpec,
): number | undefined {
  for (const col of spec.scoreColumns) {
    const num = toNonNegativeFinite(row[col]);
    if (num !== undefined) {
      const pct = spec.alreadyPercent ? num : num * 100;
      if (pct >= 0 && pct <= 100.0001) {
        return roundPct(Math.min(100, pct));
      }
    }
  }
  return undefined;
}

function decodeArchiveEntries(
  input: Uint8Array | ArrayBuffer | string | Record<string, string | Uint8Array>,
  filename?: string,
): Record<string, string> {
  const decoder = new TextDecoder();
  if (typeof input === "string") {
    const key = filename?.trim() || "benchmark.csv";
    return { [key]: input };
  }
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
    const unzipped = unzipSync(bytes);
    const out: Record<string, string> = {};
    for (const [name, data] of Object.entries(unzipped)) {
      if (name.endsWith(".csv")) {
        out[name] = decoder.decode(data);
      }
    }
    return out;
  }
  const out: Record<string, string> = {};
  for (const [name, val] of Object.entries(input)) {
    out[name] = typeof val === "string" ? val : decoder.decode(val);
  }
  return out;
}

/**
 * Parse Epoch AI benchmark ZIP archive bytes, a map of CSV files, or a single CSV string.
 */
export function parseEpochAiZipOrCsv(
  input: Uint8Array | ArrayBuffer | string | Record<string, string | Uint8Array>,
  options: { filename?: string; sourceUrl?: string } = {},
): RawModelRecord[] {
  const files = decodeArchiveEntries(input, options.filename);
  const modelMeta = buildModelMetadataMap(files["model_metadata.csv"]);
  const benchmarkMeta = buildBenchmarkMetadataMap(files["benchmark_metadata.csv"]);
  const sourceUrl = options.sourceUrl ?? EPOCH_ATTRIBUTION_URL;

  const byModel = new Map<
    string,
    {
      record: RawModelRecord;
      scoresByMetric: Map<string, RawModelScore>;
    }
  >();

  for (const [fileName, csvText] of Object.entries(files)) {
    if (!fileName.endsWith(".csv") || fileName.startsWith("epoch_capabilities_index/")) {
      continue;
    }
    const spec = resolveBenchmarkSpec(fileName, benchmarkMeta);
    if (!spec) {
      continue;
    }

    const rows = parseCsvRecords(csvText);
    for (const row of rows) {
      const modelVersion = (row["Model version"] ?? row.model_version ?? "").trim();
      if (!modelVersion) {
        continue;
      }
      const value = extractNumericScore(row, spec);
      if (value === undefined) {
        continue;
      }

      const meta = modelMeta.get(modelVersion);
      const evaluatedAt = extractEvaluationDate(row);
      const releaseDate = normalizeIsoDate(row["Release date"]) ?? meta?.date;
      const creator = normalizeEpochCreator(
        meta?.organization || row.Organization,
      );
      const rawName = formatEpochRawName(
        modelVersion,
        meta?.displayName,
        row.Name,
      );

      let entry = byModel.get(modelVersion);
      if (!entry) {
        entry = {
          record: {
            source: "epoch_ai",
            sourceModelId: modelVersion,
            rawName,
            creator,
            ...(releaseDate ? { releaseDate } : {}),
            ...(meta?.isOpenWeights !== undefined
              ? { isOpenWeights: meta.isOpenWeights }
              : {}),
            scores: [],
          },
          scoresByMetric: new Map(),
        };
        byModel.set(modelVersion, entry);
      } else {
        if (!entry.record.releaseDate && releaseDate) {
          entry.record.releaseDate = releaseDate;
        }
        if (entry.record.creator === "Unknown" && creator !== "Unknown") {
          entry.record.creator = creator;
        }
      }

      const nextScore: RawModelScore = {
        metricKey: spec.metricKey,
        value,
        unit: "%",
        ...(evaluatedAt ? { evaluatedAt } : {}),
        sourceUrl,
      };

      const existingScore = entry.scoresByMetric.get(spec.metricKey);
      if (
        !existingScore ||
        nextScore.value > existingScore.value ||
        (nextScore.value === existingScore.value &&
          (nextScore.evaluatedAt ?? "") > (existingScore.evaluatedAt ?? ""))
      ) {
        entry.scoresByMetric.set(spec.metricKey, nextScore);
      }
    }
  }

  return Array.from(byModel.values()).map(({ record, scoresByMetric }) => ({
    ...record,
    scores: Array.from(scoresByMetric.values()),
  }));
}

async function discoverEpochZipUrl(budget: TimeoutBudget): Promise<string> {
  const html = await fetchTextWithTimeout(
    EPOCH_USE_THIS_DATA_URL,
    { headers: { Accept: "text/html" } },
    budget,
  );
  const match = html.match(/href=["']([^"']*benchmark[^"']*\.zip)["']/i);
  if (!match) {
    throw new Error("Could not locate Epoch AI benchmark_data.zip download link");
  }
  return new URL(match[1], EPOCH_USE_THIS_DATA_URL).toString();
}

/**
 * Fetch and parse Epoch AI's public `benchmark_data.zip` package.
 */
export async function fetchEpochAi(
  timeoutMs = 20_000,
): Promise<RawModelRecord[]> {
  const budget = createTimeoutBudget(timeoutMs);
  let zipBytes: Uint8Array;
  let contentType: string;

  try {
    const result = await fetchBytesWithTimeout(
      EPOCH_BENCHMARK_ZIP_URL,
      { headers: { Accept: "application/zip, application/octet-stream" } },
      budget,
    );
    zipBytes = result.bytes;
    contentType = result.contentType;
  } catch (error) {
    if (budget.signal.aborted) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes("HTTP 404")) {
      throw error;
    }
    const discoveredUrl = await discoverEpochZipUrl(budget);
    const fallback = await fetchBytesWithTimeout(
      discoveredUrl,
      { headers: { Accept: "application/zip, application/octet-stream" } },
      budget,
    );
    zipBytes = fallback.bytes;
    contentType = fallback.contentType;
  }

  if (contentType.toLowerCase().includes("text/html")) {
    throw new Error("Unexpected HTML response from Epoch AI ZIP endpoint");
  }

  return parseEpochAiZipOrCsv(zipBytes);
}
