import {
  buildPaidPricing,
  fetchJsonWithTimeout,
  isTextCapableOutput,
  normalizeCreatorName,
  type RawModelRecord,
  toNonNegativeFinite,
  toPositiveFinite,
} from "./types.js";

export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";

interface OpenRouterRawModel {
  id?: string;
  name?: string;
  created?: number;
  context_length?: number;
  is_open_weight?: boolean;
  hugging_face_id?: string | null;
  pricing?: {
    prompt?: string | number;
    completion?: string | number;
  } | null;
  top_provider?: {
    context_length?: number | null;
    max_completion_tokens?: number | null;
  } | null;
  architecture?: {
    input_modalities?: string[];
    output_modalities?: string[];
  } | null;
}

function splitTitleAndCreator(
  id: string,
  name: string | undefined,
): { rawName: string; creator: string } {
  const idPrefix = id.includes("/") ? id.slice(0, id.indexOf("/")) : "";
  const title = (name ?? id).trim();
  const colonIdx = title.indexOf(": ");
  if (colonIdx > 0) {
    const prefix = title.slice(0, colonIdx).trim();
    const rest = title.slice(colonIdx + 2).trim();
    if (prefix && rest) {
      return {
        rawName: rest,
        creator: normalizeCreatorName(prefix),
      };
    }
  }
  return {
    rawName: title,
    creator: normalizeCreatorName(idPrefix),
  };
}

function unixSecondsToIsoDate(created: unknown): string | undefined {
  const seconds = toPositiveFinite(created);
  if (seconds === undefined) {
    return undefined;
  }
  const date = new Date(seconds * 1000);
  return Number.isFinite(date.getTime())
    ? date.toISOString().slice(0, 10)
    : undefined;
}

/** Parse an OpenRouter `/api/v1/models` JSON payload into RawModelRecords. */
export function parseOpenRouterPayload(payload: unknown): RawModelRecord[] {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !Array.isArray((payload as { data?: unknown }).data)
  ) {
    throw new Error("Invalid OpenRouter payload: expected { data: [] }");
  }

  const items = (payload as { data: OpenRouterRawModel[] }).data;
  const records: RawModelRecord[] = [];

  for (const item of items) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) {
      continue;
    }
    const id = item.id.trim();

    if (!isTextCapableOutput(item.architecture?.output_modalities)) {
      continue;
    }

    const { rawName, creator } = splitTitleAndCreator(id, item.name);
    const isFreeRoute = id.toLowerCase().endsWith(":free");

    let pricing: RawModelRecord["pricing"];
    if (!isFreeRoute && item.pricing) {
      const promptPerToken = toNonNegativeFinite(item.pricing.prompt);
      const completionPerToken = toNonNegativeFinite(item.pricing.completion);
      if (promptPerToken !== undefined && completionPerToken !== undefined) {
        pricing = buildPaidPricing(
          promptPerToken * 1_000_000,
          completionPerToken * 1_000_000,
          "openrouter",
          false,
        );
      }
    }

    const releaseDate = unixSecondsToIsoDate(item.created);
    const contextLength = toPositiveFinite(
      item.context_length ?? item.top_provider?.context_length,
    );
    const maxOutputTokens = toPositiveFinite(
      item.top_provider?.max_completion_tokens,
    );
    const modalities =
      Array.isArray(item.architecture?.input_modalities) &&
      item.architecture.input_modalities.length > 0
        ? item.architecture.input_modalities.filter(
            (m): m is string => typeof m === "string" && m.trim().length > 0,
          )
        : undefined;
    const hfRepoId =
      typeof item.hugging_face_id === "string" && item.hugging_face_id.trim()
        ? item.hugging_face_id.trim()
        : undefined;

    records.push({
      source: "openrouter",
      sourceModelId: id,
      rawName,
      creator,
      ...(releaseDate ? { releaseDate } : {}),
      ...(typeof item.is_open_weight === "boolean"
        ? { isOpenWeights: item.is_open_weight }
        : {}),
      ...(contextLength !== undefined ? { contextLength } : {}),
      ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
      ...(modalities && modalities.length > 0 ? { modalities } : {}),
      ...(hfRepoId ? { hfRepoId } : {}),
      ...(pricing ? { pricing } : {}),
      scores: [],
    });
  }

  return records;
}

/** Fetch live model catalog and pricing from OpenRouter. */
export async function fetchOpenRouter(
  timeoutMs = 15_000,
): Promise<RawModelRecord[]> {
  const payload = await fetchJsonWithTimeout(
    OPENROUTER_MODELS_URL,
    { headers: { Accept: "application/json" } },
    timeoutMs,
  );
  return parseOpenRouterPayload(payload);
}
