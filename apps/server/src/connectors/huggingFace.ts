import {
  createTimeoutBudget,
  fetchJsonWithTimeout,
  normalizeCreatorName,
  normalizeIsoDate,
  type RawModelRecord,
  type RawModelScore,
  toNonNegativeFinite,
  toPositiveFinite,
} from "./types.js";

export const HF_DATASETS_SERVER_URL = "https://datasets-server.huggingface.co";
export const HF_LEADERBOARD_DATASET = "open-llm-leaderboard/contents";
export const HF_LEADERBOARD_CONFIG = "default";
export const HF_LEADERBOARD_SPLIT = "train";
export const HF_ATTRIBUTION_URL =
  "https://huggingface.co/spaces/open-llm-leaderboard/open_llm_leaderboard";

const HF_PAGE_SIZE = 100;
const HF_DEFAULT_SLICE_LIMIT = 300;
const HF_FILTER_BATCH_SIZE = 15;
const HF_OFFICIAL_FILTER =
  '"Official Providers"=true AND "Available on the hub"=true';

interface HfScoreFieldSpec {
  metricKey: string;
  columns: readonly string[];
}

const HF_SCORE_FIELDS: readonly HfScoreFieldSpec[] = [
  { metricKey: "mmlu_pro", columns: ["MMLU-PRO", "MMLU-Pro"] },
  { metricKey: "gpqa", columns: ["GPQA"] },
  { metricKey: "math_lvl_5", columns: ["MATH Lvl 5"] },
  { metricKey: "ifeval", columns: ["IFEval"] },
  { metricKey: "bbh", columns: ["BBH"] },
  { metricKey: "musr", columns: ["MUSR", "MuSR"] },
  { metricKey: "hf_average", columns: ["Average ⬆️", "Average"] },
];

const PRECISION_RANK: Record<string, number> = {
  bfloat16: 4,
  float16: 3,
  float32: 2,
};

interface ParsedCandidate {
  record: RawModelRecord;
  rank: number;
  avgScore: number;
}

function buildDatasetsServerUrl(
  endpoint: "filter" | "search" | "rows",
  params: Record<string, string | number>,
): string {
  const url = new URL(`${HF_DATASETS_SERVER_URL}/${endpoint}`);
  url.searchParams.set("dataset", HF_LEADERBOARD_DATASET);
  url.searchParams.set("config", HF_LEADERBOARD_CONFIG);
  url.searchParams.set("split", HF_LEADERBOARD_SPLIT);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function extractHfRepoId(row: Record<string, unknown>): string | undefined {
  if (typeof row.fullname === "string" && row.fullname.trim()) {
    return row.fullname.trim();
  }
  if (typeof row.Model === "string") {
    const text = row.Model.replace(/<[^>]+>/g, " ").trim();
    const match = text.match(/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/);
    if (match) {
      return match[1];
    }
  }
  return undefined;
}

function resolveOpenWeights(row: Record<string, unknown>): boolean {
  const typeValue = typeof row.Type === "string" ? row.Type.toLowerCase() : "";
  if (typeValue.includes("proprietary") || typeValue.includes("closed")) {
    return false;
  }
  return true;
}

function extractRawName(repoId: string, row: Record<string, unknown>): string {
  const slashIdx = repoId.indexOf("/");
  if (slashIdx > 0 && slashIdx < repoId.length - 1) {
    return repoId.slice(slashIdx + 1);
  }
  if (typeof row.eval_name === "string" && row.eval_name.trim()) {
    return row.eval_name.trim();
  }
  return repoId;
}

function extractCreator(repoId: string): string {
  const slashIdx = repoId.indexOf("/");
  if (slashIdx <= 0) {
    return "Unknown";
  }
  return normalizeCreatorName(repoId.slice(0, slashIdx));
}

function computeCandidateRank(row: Record<string, unknown>): number {
  const weightType =
    typeof row["Weight type"] === "string"
      ? row["Weight type"].trim().toLowerCase()
      : "";
  const precision =
    typeof row.Precision === "string" ? row.Precision.trim().toLowerCase() : "";
  const isOriginal = weightType === "original" ? 10 : 0;
  return isOriginal + (PRECISION_RANK[precision] ?? 1);
}

function extractScores(
  row: Record<string, unknown>,
  evaluatedAt: string | undefined,
  sourceUrl: string,
): RawModelScore[] {
  const scores: RawModelScore[] = [];
  for (const field of HF_SCORE_FIELDS) {
    for (const col of field.columns) {
      const value = toNonNegativeFinite(row[col]);
      if (value !== undefined) {
        scores.push({
          metricKey: field.metricKey,
          value,
          unit: "%",
          ...(evaluatedAt ? { evaluatedAt } : {}),
          sourceUrl,
        });
        break;
      }
    }
  }
  return scores;
}

function extractRowObjects(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null,
    );
  }
  if (
    typeof payload === "object" &&
    payload !== null &&
    Array.isArray((payload as { rows?: unknown }).rows)
  ) {
    const items = (payload as { rows: unknown[] }).rows;
    return items
      .map((entry) => {
        if (typeof entry !== "object" || entry === null) {
          return undefined;
        }
        const wrapped = (entry as { row?: unknown }).row;
        return typeof wrapped === "object" && wrapped !== null
          ? (wrapped as Record<string, unknown>)
          : (entry as Record<string, unknown>);
      })
      .filter((item): item is Record<string, unknown> => item !== undefined);
  }
  if (
    typeof payload === "object" &&
    payload !== null &&
    typeof (payload as { error?: unknown }).error === "string"
  ) {
    throw new Error(
      `Hugging Face Datasets Server error: ${(payload as { error: string }).error}`,
    );
  }
  throw new Error(
    "Invalid Hugging Face Datasets Server payload: expected { rows: [] }",
  );
}

function deduplicateCandidates(
  candidates: ParsedCandidate[],
): RawModelRecord[] {
  const bestById = new Map<string, ParsedCandidate>();
  for (const candidate of candidates) {
    const key = candidate.record.sourceModelId;
    const existing = bestById.get(key);
    if (
      !existing ||
      candidate.rank > existing.rank ||
      (candidate.rank === existing.rank &&
        candidate.avgScore > existing.avgScore)
    ) {
      bestById.set(key, candidate);
    }
  }
  return Array.from(bestById.values(), (entry) => entry.record);
}

/**
 * Parse Hugging Face Open LLM Leaderboard Datasets Server rows into RawModelRecords.
 */
export function parseHuggingFaceRows(payload: unknown): RawModelRecord[] {
  const rowObjects = extractRowObjects(payload);
  const candidates: ParsedCandidate[] = [];

  for (const row of rowObjects) {
    if (row.Flagged === true) {
      continue;
    }
    const repoId = extractHfRepoId(row);
    if (!repoId) {
      continue;
    }

    const releaseDate = normalizeIsoDate(
      row["Upload To Hub Date"] ?? row["Submission Date"],
    );
    const evaluatedAt = normalizeIsoDate(
      row["Submission Date"] ?? row["Upload To Hub Date"],
    );
    const sourceUrl = `https://huggingface.co/${repoId}`;
    const scores = extractScores(row, evaluatedAt, sourceUrl);
    if (scores.length === 0) {
      continue;
    }

    const parameterCount = toPositiveFinite(
      row["#Params (B)"] ??
        row["Params (B)"] ??
        row["#Params"] ??
        row.parameterCount,
    );
    const rawLicense = row["Hub License"] ?? row.License;
    const license =
      typeof rawLicense === "string" && rawLicense.trim()
        ? rawLicense.trim()
        : undefined;
    const avgScore =
      scores.find((s) => s.metricKey === "hf_average")?.value ?? -1;

    candidates.push({
      record: {
        source: "huggingface",
        sourceModelId: repoId,
        rawName: extractRawName(repoId, row),
        creator: extractCreator(repoId),
        ...(releaseDate ? { releaseDate } : {}),
        isOpenWeights: resolveOpenWeights(row),
        hfRepoId: repoId,
        ...(parameterCount !== undefined ? { parameterCount } : {}),
        ...(license ? { license } : {}),
        scores,
      },
      rank: computeCandidateRank(row),
      avgScore,
    });
  }

  return deduplicateCandidates(candidates);
}

interface HfPaginatedResponse {
  rows?: unknown[];
  num_rows_total?: number;
}

/**
 * Fetch the startup slice (default 3 paginated chunks of 100 official available rows)
 * from Hugging Face Open LLM Leaderboard.
 */
export async function fetchHuggingFaceTopSlice(
  limit = HF_DEFAULT_SLICE_LIMIT,
  timeoutMs = 20_000,
): Promise<RawModelRecord[]> {
  if (limit <= 0) {
    return [];
  }

  const budget = createTimeoutBudget(timeoutMs);
  const rawRows: unknown[] = [];
  for (let offset = 0; offset < limit; offset += HF_PAGE_SIZE) {
    const length = Math.min(HF_PAGE_SIZE, limit - offset);
    const url = buildDatasetsServerUrl("filter", {
      where: HF_OFFICIAL_FILTER,
      offset,
      length,
    });
    const payload = await fetchJsonWithTimeout<HfPaginatedResponse>(
      url,
      { headers: { Accept: "application/json" } },
      budget,
    );
    const pageRows = Array.isArray(payload.rows) ? payload.rows : [];
    rawRows.push(...pageRows);

    if (pageRows.length < length) {
      break;
    }
    if (
      typeof payload.num_rows_total === "number" &&
      offset + pageRows.length >= payload.num_rows_total
    ) {
      break;
    }
  }

  return parseHuggingFaceRows({ rows: rawRows });
}

/**
 * Re-hydrate pinned Hugging Face open-weights models by exact `fullname` repo IDs.
 */
export async function fetchHuggingFaceByIds(
  hfIds: string[],
  timeoutMs = 15_000,
): Promise<RawModelRecord[]> {
  const uniqueIds = Array.from(
    new Set(hfIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (uniqueIds.length === 0) {
    return [];
  }

  const budget = createTimeoutBudget(timeoutMs);
  const rawRows: unknown[] = [];
  for (let i = 0; i < uniqueIds.length; i += HF_FILTER_BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + HF_FILTER_BATCH_SIZE);
    const whereClause = batch
      .map((id) => `"fullname"='${id.replaceAll("'", "''")}'`)
      .join(" OR ");
    const url = buildDatasetsServerUrl("filter", {
      where: whereClause,
      offset: 0,
      length: Math.min(HF_PAGE_SIZE, batch.length * 4),
    });
    const payload = await fetchJsonWithTimeout<HfPaginatedResponse>(
      url,
      { headers: { Accept: "application/json" } },
      budget,
    );
    if (Array.isArray(payload.rows)) {
      rawRows.push(...payload.rows);
    }
  }

  return parseHuggingFaceRows({ rows: rawRows });
}

/**
 * On-demand search against Hugging Face Open LLM Leaderboard Datasets Server.
 */
export async function searchHuggingFace(
  query: string,
  timeoutMs = 15_000,
): Promise<RawModelRecord[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const url = buildDatasetsServerUrl("search", {
    query: trimmed,
    offset: 0,
    length: 50,
  });
  const payload = await fetchJsonWithTimeout(
    url,
    { headers: { Accept: "application/json" } },
    timeoutMs,
  );
  return parseHuggingFaceRows(payload);
}
