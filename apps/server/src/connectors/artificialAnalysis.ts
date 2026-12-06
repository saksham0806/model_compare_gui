import {
  buildPaidPricing,
  fetchJsonWithTimeout,
  normalizeCreatorName,
  normalizeIsoDate,
  type RawModelRecord,
  type RawModelScore,
  toNonNegativeFinite,
  toPositiveFinite,
} from "./types.js";

export const ARTIFICIAL_ANALYSIS_FREE_URL =
  "https://artificialanalysis.ai/api/v2/language/models/free";

interface ArtificialAnalysisRawModel {
  id?: string;
  name?: string;
  slug?: string;
  release_date?: string;
  context_length?: number;
  open_weights?: boolean;
  model_creator?: {
    name?: string;
    slug?: string;
  } | null;
  evaluations?: Record<string, unknown> | null;
  pricing?: {
    price_1m_input_tokens?: number | null;
    price_1m_output_tokens?: number | null;
  } | null;
  median_output_tokens_per_second?: number | null;
  median_time_to_first_token_seconds?: number | null;
}

const AA_INDEX_MAPPINGS: ReadonlyArray<[string, string]> = [
  ["artificial_analysis_intelligence_index", "aa_intelligence_index"],
  ["artificial_analysis_coding_index", "aa_coding_index"],
  ["artificial_analysis_math_index", "aa_math_index"],
];

/** Parse an Artificial Analysis free-tier `/api/v2/language/models/free` payload. */
export function parseArtificialAnalysisPayload(
  payload: unknown,
): RawModelRecord[] {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !Array.isArray((payload as { data?: unknown }).data)
  ) {
    throw new Error(
      "Invalid Artificial Analysis payload: expected { data: [] }",
    );
  }

  const items = (payload as { data: ArtificialAnalysisRawModel[] }).data;
  const records: RawModelRecord[] = [];

  for (const item of items) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const sourceModelId = (item.id || item.slug || "").trim();
    if (!sourceModelId) {
      continue;
    }

    const rawName = (item.name || item.slug || sourceModelId).trim();
    const creator = normalizeCreatorName(
      item.model_creator?.name || item.model_creator?.slug || "Unknown",
    );
    const sourceUrl = item.slug
      ? `https://artificialanalysis.ai/models/${encodeURIComponent(item.slug)}`
      : "https://artificialanalysis.ai";

    const scores: RawModelScore[] = [];
    if (item.evaluations && typeof item.evaluations === "object") {
      for (const [rawKey, metricKey] of AA_INDEX_MAPPINGS) {
        const value = toNonNegativeFinite(item.evaluations[rawKey]);
        if (value !== undefined) {
          scores.push({
            metricKey,
            value,
            unit: "index",
            sourceUrl,
          });
        }
      }
    }

    const speed = toPositiveFinite(item.median_output_tokens_per_second);
    if (speed !== undefined) {
      scores.push({
        metricKey: "output_speed_tps",
        value: speed,
        unit: "tok_per_s",
        sourceUrl,
      });
    }

    const ttft = toPositiveFinite(item.median_time_to_first_token_seconds);
    if (ttft !== undefined) {
      scores.push({
        metricKey: "ttft_seconds",
        value: ttft,
        unit: "seconds",
        sourceUrl,
      });
    }

    const pricing = item.pricing
      ? buildPaidPricing(
          item.pricing.price_1m_input_tokens,
          item.pricing.price_1m_output_tokens,
          "artificial_analysis",
          false,
        )
      : undefined;

    const releaseDate = normalizeIsoDate(item.release_date);
    const contextLength = toPositiveFinite(item.context_length);

    records.push({
      source: "artificial_analysis",
      sourceModelId,
      rawName,
      creator,
      ...(releaseDate ? { releaseDate } : {}),
      ...(typeof item.open_weights === "boolean"
        ? { isOpenWeights: item.open_weights }
        : {}),
      ...(contextLength !== undefined ? { contextLength } : {}),
      ...(pricing ? { pricing } : {}),
      scores,
    });
  }

  return records;
}

/**
 * Fetch Artificial Analysis free-tier benchmarks, speed, TTFT, and fallback pricing.
 * Sends `x-api-key` exclusively to `https://artificialanalysis.ai/api/v2/language/models/free`.
 */
export async function fetchArtificialAnalysis(
  apiKey: string,
  timeoutMs = 15_000,
): Promise<RawModelRecord[]> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    return [];
  }

  const payload = await fetchJsonWithTimeout(
    ARTIFICIAL_ANALYSIS_FREE_URL,
    {
      headers: {
        "x-api-key": trimmedKey,
        Accept: "application/json",
      },
    },
    timeoutMs,
  );
  return parseArtificialAnalysisPayload(payload);
}
