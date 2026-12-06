import { parse } from "csv-parse/sync";
import {
  createTimeoutBudget,
  fetchJsonWithTimeout,
  fetchTextWithTimeout,
  normalizeCreatorName,
  normalizeIsoDate,
  type RawModelRecord,
  type RawModelScore,
  type TimeoutBudget,
  toNonNegativeFinite,
} from "./types.js";

export const LIVEBENCH_BASE_URL = "https://livebench.ai";
export const LIVEBENCH_GITHUB_RAW_URL =
  "https://raw.githubusercontent.com/LiveBench/livebench.github.io/main/public";
export const LIVEBENCH_ATTRIBUTION_URL = "https://livebench.ai";
export const LIVEBENCH_DEFAULT_V2_RELEASE = "20261106";
export const LIVEBENCH_DEFAULT_V1_RELEASE = "2026-06-25";

export type LiveBenchPayloadInput =
  | string
  | {
      csvText?: string;
      rows?: Array<Record<string, unknown>>;
      categories?: Record<string, unknown>;
      evaluatedAt?: string;
      sourceUrl?: string;
    };

export interface LiveBenchParseOptions {
  categories?: Record<string, unknown>;
  evaluatedAt?: string;
  sourceUrl?: string;
}

const LIVEBENCH_CATEGORY_KEYS: Record<string, string> = {
  global: "livebench_global",
  "global average": "livebench_global",
  overall: "livebench_global",
  ga: "livebench_global",
  reasoning: "livebench_reasoning",
  coding: "livebench_coding",
  "agentic coding": "livebench_agentic_coding",
  math: "livebench_math",
  mathematics: "livebench_math",
  "data analysis": "livebench_data",
  data: "livebench_data",
  language: "livebench_language",
  if: "livebench_if",
  "instruction following": "livebench_if",
  "long agentic": "livebench_long_agentic",
  browser: "livebench_browser",
  research: "livebench_research",
  design: "livebench_design",
};

const LIVEBENCH_CREATOR_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/^claude/i, "Anthropic"],
  [/^(?:gpt|chatgpt|o[134](?:$|[-_]))/i, "OpenAI"],
  [/^(?:gemini|gemma|learnlm)/i, "Google"],
  [/^deepseek/i, "DeepSeek"],
  [/^(?:qwen|qwq)/i, "Qwen"],
  [/^glm/i, "Zhipu AI"],
  [/^kimi/i, "Moonshot AI"],
  [/^minimax/i, "MiniMax"],
  [/^grok/i, "xAI"],
  [/^(?:mistral|mixtral|codestral|pixtral|ministral|devstral|magistral)/i, "Mistral"],
  [/^(?:llama|muse)/i, "Meta"],
  [/^command/i, "Cohere"],
  [/^(?:ergo|amazon\.nova|nova)/i, "Amazon"],
  [/^step/i, "StepFun"],
  [/^mimo/i, "Xiaomi"],
  [/^nemotron/i, "NVIDIA"],
  [/^phi/i, "Microsoft"],
  [/^inkling/i, "Thinking Machines"],
  [/^smaug/i, "Abacus.AI"],
  [/^arcee/i, "Arcee"],
  [/^olmo/i, "AllenAI"],
  [/^reka/i, "Reka"],
  [/^perplexity/i, "Perplexity"],
  [/^yi/i, "01.AI"],
];

function resolveLiveBenchCreator(modelId: string): string {
  for (const [pattern, creator] of LIVEBENCH_CREATOR_PATTERNS) {
    if (pattern.test(modelId)) {
      return creator;
    }
  }
  return "Unknown";
}

function mapCategoryToMetricKey(categoryName: string): string {
  const normalized = categoryName.trim().toLowerCase();
  const mapped = LIVEBENCH_CATEGORY_KEYS[normalized];
  if (mapped) {
    return mapped;
  }
  const slug = normalized.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `livebench_${slug}`;
}

function roundScore(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function parseCsvRows(csvText: string): Array<Record<string, unknown>> {
  const trimmed = csvText.trim();
  if (!trimmed || trimmed.startsWith("<")) {
    throw new Error("Invalid LiveBench CSV payload");
  }
  const rows = parse(trimmed, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  }) as Array<Record<string, unknown>>;

  if (
    rows.length > 0 &&
    !("model" in rows[0]) &&
    !("Model" in rows[0])
  ) {
    throw new Error("Invalid LiveBench CSV payload: missing model column");
  }
  return rows;
}

function extractCategoryWeights(
  categories: Record<string, unknown> | undefined,
): Record<string, number> {
  const weights: Record<string, number> = {};
  const rawWeights = categories?._overall_weights;
  if (!rawWeights || typeof rawWeights !== "object") {
    return weights;
  }
  for (const [key, val] of Object.entries(
    rawWeights as Record<string, unknown>,
  )) {
    const num = toNonNegativeFinite(val);
    if (num !== undefined && num > 0) {
      weights[key] = num;
    }
  }
  return weights;
}

function computeRowCategoryScores(
  row: Record<string, unknown>,
  categories: Record<string, unknown> | undefined,
  evaluatedAt: string | undefined,
  sourceUrl: string,
): RawModelScore[] {
  const scores: RawModelScore[] = [];

  if (categories && typeof categories === "object") {
    const weights = extractCategoryWeights(categories);
    let weightedSum = 0;
    let totalWeight = 0;

    for (const [categoryName, cols] of Object.entries(categories)) {
      if (categoryName.startsWith("_") || !Array.isArray(cols)) {
        continue;
      }
      const values = cols
        .map((col) =>
          typeof col === "string" ? toNonNegativeFinite(row[col]) : undefined,
        )
        .filter((v): v is number => v !== undefined);

      if (values.length === 0) {
        continue;
      }
      const avg = values.reduce((sum, v) => sum + v, 0) / values.length;
      const metricKey = mapCategoryToMetricKey(categoryName);
      scores.push({
        metricKey,
        value: roundScore(avg),
        unit: "%",
        ...(evaluatedAt ? { evaluatedAt } : {}),
        sourceUrl,
      });

      const weight = weights[categoryName] ?? 1;
      if (weight > 0) {
        weightedSum += avg * weight;
        totalWeight += weight;
      }
    }

    if (totalWeight > 0) {
      scores.unshift({
        metricKey: "livebench_global",
        value: roundScore(weightedSum / totalWeight),
        unit: "%",
        ...(evaluatedAt ? { evaluatedAt } : {}),
        sourceUrl,
      });
    }
    return scores;
  }

  for (const [col, rawVal] of Object.entries(row)) {
    const lower = col.trim().toLowerCase();
    if (lower === "model" || lower === "name" || lower === "displayname") {
      continue;
    }
    const val = toNonNegativeFinite(rawVal);
    if (val === undefined) {
      continue;
    }
    const metricKey = mapCategoryToMetricKey(col);
    scores.push({
      metricKey,
      value: roundScore(val),
      unit: "%",
      ...(evaluatedAt ? { evaluatedAt } : {}),
      sourceUrl,
    });
  }
  return scores;
}

function buildRawName(
  modelId: string,
  row: Record<string, unknown>,
): string {
  const explicitName =
    typeof row.displayName === "string"
      ? row.displayName.trim()
      : typeof row.name === "string"
        ? row.name.trim()
        : "";
  if (!explicitName) {
    return modelId;
  }

  // Keep reasoning/effort suffixes intact if displayName stripped them.
  const suffixMatch = modelId.match(
    /(-(thinking(?:-\d+k)?|nothinking|xhigh|high|medium|low|max)(?:-effort)?)$/i,
  );
  if (suffixMatch) {
    const suffixToken = suffixMatch[2].toLowerCase();
    if (!explicitName.toLowerCase().includes(suffixToken)) {
      return `${explicitName} (${suffixMatch[1].replace(/^-/, "")})`;
    }
  }
  return explicitName;
}

/**
 * Parse a LiveBench CSV/JSON payload (v1 task-level or v2 suite-level) into RawModelRecords.
 */
export function parseLiveBenchPayload(
  input: LiveBenchPayloadInput,
  options: LiveBenchParseOptions = {},
): RawModelRecord[] {
  const isString = typeof input === "string";
  const csvText = isString ? input : input.csvText;
  const categories = isString
    ? options.categories
    : (input.categories ?? options.categories);
  const evaluatedAt = normalizeIsoDate(
    isString ? options.evaluatedAt : (input.evaluatedAt ?? options.evaluatedAt),
  );
  const sourceUrl =
    (isString ? options.sourceUrl : (input.sourceUrl ?? options.sourceUrl)) ??
    LIVEBENCH_ATTRIBUTION_URL;

  const rows =
    !isString && Array.isArray(input.rows)
      ? input.rows
      : typeof csvText === "string"
        ? parseCsvRows(csvText)
        : [];

  const records: RawModelRecord[] = [];
  for (const row of rows) {
    const modelId = String(row.model ?? row.Model ?? "").trim();
    if (!modelId) {
      continue;
    }
    const scores = computeRowCategoryScores(
      row,
      categories,
      evaluatedAt,
      sourceUrl,
    );
    if (scores.length === 0) {
      continue;
    }
    const creator =
      typeof row.organization === "string" && row.organization.trim()
        ? normalizeCreatorName(row.organization)
        : resolveLiveBenchCreator(modelId);

    records.push({
      source: "livebench",
      sourceModelId: modelId,
      rawName: buildRawName(modelId, row),
      creator,
      scores,
    });
  }

  return records;
}

function parseReleaseDateId(raw: string): string | undefined {
  if (/^\d{8}$/.test(raw)) {
    return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  }
  return normalizeIsoDate(raw);
}

async function discoverLatestReleases(budget: TimeoutBudget): Promise<{
  v2Release: string;
  v1Release: string;
}> {
  let v2Release = LIVEBENCH_DEFAULT_V2_RELEASE;
  let v1Release = LIVEBENCH_DEFAULT_V1_RELEASE;

  try {
    const html = await fetchTextWithTimeout(
      LIVEBENCH_BASE_URL,
      { headers: { Accept: "text/html" } },
      budget,
    );
    const scriptMatch = html.match(/src=["'](\.?\/static\/js\/main\.[^"']+\.js)["']/);
    if (!scriptMatch) {
      return { v2Release, v1Release };
    }
    const jsUrl = new URL(scriptMatch[1], LIVEBENCH_BASE_URL).toString();
    const js = await fetchTextWithTimeout(jsUrl, {}, budget);

    const v2Arrays = [
      ...js.matchAll(
        /\[\s*"20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])"(?:\s*,\s*"20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])")*\s*\]/g,
      ),
    ];
    if (v2Arrays.length > 0) {
      const releases = v2Arrays
        .flatMap((m) => [...m[0].matchAll(/"(\d{8})"/g)].map((d) => d[1]))
        .sort();
      if (releases.length > 0) {
        v2Release = releases[releases.length - 1];
      }
    }

    const v1Match = js.match(/\[\s*"2024-06-24"(?:\s*,\s*"\d{4}-\d{2}-\d{2}")+\s*\]/);
    if (v1Match) {
      const dates = [...v1Match[0].matchAll(/"(\d{4}-\d{2}-\d{2})"/g)].map(
        (m) => m[1],
      );
      if (dates.length > 0) {
        v1Release = dates[dates.length - 1];
      }
    }
  } catch (error) {
    if (budget.signal.aborted) {
      throw error;
    }
    // Fall back to known live release IDs; downstream dataset fetches still throw on upstream outage.
  }

  return { v2Release, v1Release };
}

async function fetchV1Release(
  v1Release: string,
  budget: TimeoutBudget,
): Promise<RawModelRecord[]> {
  const dateSlug = v1Release.replaceAll("-", "_");
  const primaryCsv = `${LIVEBENCH_BASE_URL}/v1/table_${dateSlug}.csv`;
  const primaryCat = `${LIVEBENCH_BASE_URL}/v1/categories_${dateSlug}.json`;

  try {
    const [csvText, categories] = await Promise.all([
      fetchTextWithTimeout(primaryCsv, {}, budget),
      fetchJsonWithTimeout<Record<string, unknown>>(primaryCat, {}, budget),
    ]);
    return parseLiveBenchPayload({
      csvText,
      categories,
      evaluatedAt: v1Release,
    });
  } catch (error) {
    if (budget.signal.aborted) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes("HTTP 404")) {
      throw error;
    }
    const mirrorCsv = `${LIVEBENCH_GITHUB_RAW_URL}/table_${dateSlug}.csv`;
    const mirrorCat = `${LIVEBENCH_GITHUB_RAW_URL}/categories_${dateSlug}.json`;
    const [csvText, categories] = await Promise.all([
      fetchTextWithTimeout(mirrorCsv, {}, budget),
      fetchJsonWithTimeout<Record<string, unknown>>(mirrorCat, {}, budget),
    ]);
    return parseLiveBenchPayload({
      csvText,
      categories,
      evaluatedAt: v1Release,
    });
  }
}

async function fetchV2Release(
  v2Release: string,
  budget: TimeoutBudget,
): Promise<RawModelRecord[]> {
  const csvUrl = `${LIVEBENCH_BASE_URL}/data/${v2Release}/table.csv`;
  const catUrl = `${LIVEBENCH_BASE_URL}/data/${v2Release}/categories.json`;
  const [csvText, categories] = await Promise.all([
    fetchTextWithTimeout(csvUrl, {}, budget),
    fetchJsonWithTimeout<Record<string, unknown>>(catUrl, {}, budget),
  ]);
  return parseLiveBenchPayload({
    csvText,
    categories,
    evaluatedAt: parseReleaseDateId(v2Release),
  });
}

function mergeReleaseRecords(
  v1Records: RawModelRecord[],
  v2Records: RawModelRecord[],
): RawModelRecord[] {
  const byId = new Map<string, RawModelRecord>();

  for (const record of v1Records) {
    byId.set(record.sourceModelId, {
      ...record,
      scores: [...record.scores],
    });
  }

  for (const record of v2Records) {
    const existing = byId.get(record.sourceModelId);
    if (!existing) {
      byId.set(record.sourceModelId, record);
      continue;
    }
    const mergedScores = new Map(
      existing.scores.map((score) => [score.metricKey, score]),
    );
    for (const score of record.scores) {
      mergedScores.set(score.metricKey, score);
    }
    byId.set(record.sourceModelId, {
      ...existing,
      scores: Array.from(mergedScores.values()),
    });
  }

  return Array.from(byId.values());
}

/**
 * Fetch and parse LiveBench v1 and v2 public scoreboard datasets.
 */
export async function fetchLiveBench(
  timeoutMs = 20_000,
): Promise<RawModelRecord[]> {
  const budget = createTimeoutBudget(timeoutMs);
  const { v2Release, v1Release } = await discoverLatestReleases(budget);

  const [v2Outcome, v1Outcome] = await Promise.allSettled([
    fetchV2Release(v2Release, budget),
    fetchV1Release(v1Release, budget),
  ]);

  if (v2Outcome.status === "rejected" && v1Outcome.status === "rejected") {
    const reason =
      v2Outcome.reason instanceof Error
        ? v2Outcome.reason.message
        : String(v2Outcome.reason);
    throw new Error(`LiveBench fetch failed: ${reason}`);
  }

  const v1Records = v1Outcome.status === "fulfilled" ? v1Outcome.value : [];
  const v2Records = v2Outcome.status === "fulfilled" ? v2Outcome.value : [];
  return mergeReleaseRecords(v1Records, v2Records);
}
