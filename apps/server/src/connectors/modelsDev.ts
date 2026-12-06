import {
  buildPaidPricing,
  fetchJsonWithTimeout,
  isTextCapableOutput,
  normalizeCreatorName,
  normalizeIsoDate,
  type RawModelRecord,
  toPositiveFinite,
} from "./types.js";

export const MODELS_DEV_API_URL = "https://models.dev/api.json";

interface ModelsDevRawModel {
  id?: string;
  name?: string;
  family?: string;
  type?: string;
  release_date?: string;
  open_weights?: boolean;
  canonical_model_id?: string;
  modalities?: {
    input?: string[];
    output?: string[];
  } | null;
  limit?: {
    context?: number;
    output?: number;
  } | null;
  cost?: {
    input?: number;
    output?: number;
    prompt?: number;
    completion?: number;
  } | null;
}

interface ModelsDevRawProvider {
  id?: string;
  name?: string;
  models?: Record<string, ModelsDevRawModel>;
}

const NON_LLM_TYPES = new Set([
  "embedding",
  "image",
  "video",
  "transcription",
  "speech",
  "reranking",
]);

const FIRST_PARTY_PROVIDER_CREATORS: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  xai: "xAI",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  meta: "Meta",
  cohere: "Cohere",
  perplexity: "Perplexity",
  moonshotai: "Moonshot AI",
  "moonshotai-cn": "Moonshot AI",
  zhipuai: "Zhipu AI",
  zai: "Zhipu AI",
  minimax: "MiniMax",
  "minimax-cn": "MiniMax",
  alibaba: "Alibaba",
  "alibaba-cn": "Alibaba",
  qwen: "Qwen",
  stepfun: "StepFun",
  xiaomi: "Xiaomi",
  upstage: "Upstage",
  inception: "Inception",
  poolside: "Poolside",
  sakana: "Sakana AI",
};

const MODEL_CREATOR_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\bclaude\b/i, "Anthropic"],
  [/(?:^|\/|\s)(?:gpt|o[134](?:$|[-_\s])|chatgpt)/i, "OpenAI"],
  [/\b(?:gemini|gemma)\b/i, "Google"],
  [/\bllama\b/i, "Meta"],
  [/\bdeepseek\b/i, "DeepSeek"],
  [/\b(?:qwen|qwq)\b/i, "Qwen"],
  [/\b(?:mistral|mixtral|codestral|pixtral|ministral|devstral|magistral)\b/i, "Mistral"],
  [/\bgrok\b/i, "xAI"],
  [/\bcommand\b/i, "Cohere"],
  [/\bkimi\b/i, "Moonshot AI"],
  [/\bglm\b/i, "Zhipu AI"],
  [/\bminimax\b/i, "MiniMax"],
  [/\bsonar\b/i, "Perplexity"],
  [/\bnova\b/i, "Amazon"],
];

function resolveCreator(
  providerId: string,
  providerName: string | undefined,
  modelId: string,
  model: ModelsDevRawModel,
): string {
  if (
    typeof model.canonical_model_id === "string" &&
    model.canonical_model_id.includes("/")
  ) {
    const prefix = model.canonical_model_id.slice(
      0,
      model.canonical_model_id.indexOf("/"),
    );
    if (prefix.trim()) {
      return normalizeCreatorName(prefix);
    }
  }

  const candidates = [modelId, model.name, model.family].filter(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  for (const candidate of candidates) {
    for (const [pattern, creator] of MODEL_CREATOR_PATTERNS) {
      if (pattern.test(candidate)) {
        return creator;
      }
    }
  }

  return (
    FIRST_PARTY_PROVIDER_CREATORS[providerId] ??
    normalizeCreatorName(providerName || providerId)
  );
}

function isFirstPartyHost(providerId: string, creator: string): boolean {
  const providerCreator = FIRST_PARTY_PROVIDER_CREATORS[providerId];
  if (!providerCreator) {
    return false;
  }
  if (providerCreator === creator) {
    return true;
  }
  return providerId.startsWith("alibaba") && creator === "Qwen";
}

/** Parse a Models.dev `/api.json` payload into RawModelRecords. */
export function parseModelsDevPayload(payload: unknown): RawModelRecord[] {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new Error("Invalid Models.dev payload: expected provider map object");
  }

  const records: RawModelRecord[] = [];

  for (const [providerKey, provider] of Object.entries(
    payload as Record<string, ModelsDevRawProvider>,
  )) {
    if (!provider || typeof provider.models !== "object" || !provider.models) {
      continue;
    }
    const providerId = (provider.id || providerKey).toLowerCase();

    for (const [modelKey, model] of Object.entries(provider.models)) {
      if (!model || typeof model !== "object") {
        continue;
      }
      if (
        typeof model.type === "string" &&
        NON_LLM_TYPES.has(model.type.toLowerCase())
      ) {
        continue;
      }
      if (!isTextCapableOutput(model.modalities?.output)) {
        continue;
      }

      const modelId = (model.id || modelKey).trim();
      if (!modelId) {
        continue;
      }

      const rawName = (model.name || modelId).trim();
      const creator = resolveCreator(providerId, provider.name, modelId, model);
      const firstParty = isFirstPartyHost(providerId, creator);

      const inputCost = model.cost?.input ?? model.cost?.prompt;
      const outputCost = model.cost?.output ?? model.cost?.completion;
      const pricing = buildPaidPricing(
        inputCost,
        outputCost,
        providerId,
        firstParty,
      );

      const releaseDate = normalizeIsoDate(model.release_date);
      const contextLength = toPositiveFinite(model.limit?.context);
      const maxOutputTokens = toPositiveFinite(model.limit?.output);
      const modalities =
        Array.isArray(model.modalities?.input) &&
        model.modalities.input.length > 0
          ? model.modalities.input.filter(
              (m): m is string => typeof m === "string" && m.trim().length > 0,
            )
          : undefined;

      records.push({
        source: "models_dev",
        sourceModelId: `${providerId}/${modelId}`,
        rawName,
        creator,
        ...(releaseDate ? { releaseDate } : {}),
        ...(typeof model.open_weights === "boolean"
          ? { isOpenWeights: model.open_weights }
          : {}),
        ...(contextLength !== undefined ? { contextLength } : {}),
        ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
        ...(modalities && modalities.length > 0 ? { modalities } : {}),
        ...(pricing ? { pricing } : {}),
        scores: [],
      });
    }
  }

  return records;
}

/** Fetch live multi-provider catalog, limits, and USD/1M pricing from Models.dev. */
export async function fetchModelsDev(
  timeoutMs = 15_000,
): Promise<RawModelRecord[]> {
  const payload = await fetchJsonWithTimeout(
    MODELS_DEV_API_URL,
    { headers: { Accept: "application/json" } },
    timeoutMs,
  );
  return parseModelsDevPayload(payload);
}
