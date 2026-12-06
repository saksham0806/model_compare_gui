import type { MetricUnit, SyncSourceId } from "@model-compare/shared";

export interface RawPricing {
  inputPer1M: number;
  outputPer1M: number;
  hostId?: string;
  isFirstParty?: boolean;
}

export interface RawModelScore {
  metricKey: string;
  value: number;
  unit: MetricUnit;
  evaluatedAt?: string;
  sourceUrl: string;
}

export interface RawModelRecord {
  source: SyncSourceId;
  sourceModelId: string;
  rawName: string;
  creator: string;
  releaseDate?: string;
  isOpenWeights?: boolean;
  contextLength?: number;
  maxOutputTokens?: number;
  modalities?: string[];
  hfRepoId?: string;
  parameterCount?: number;
  license?: string;
  pricing?: RawPricing;
  scores: RawModelScore[];
}

const CREATOR_ALIASES: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  meta: "Meta",
  "meta-llama": "Meta",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  mistralai: "Mistral",
  qwen: "Qwen",
  alibaba: "Alibaba",
  "alibaba-cn": "Alibaba",
  "x-ai": "xAI",
  xai: "xAI",
  cohere: "Cohere",
  zhipuai: "Zhipu AI",
  zhipu: "Zhipu AI",
  "z-ai": "Zhipu AI",
  zai: "Zhipu AI",
  "z.ai": "Zhipu AI",
  "z.ai (zhipu ai)": "Zhipu AI",
  moonshotai: "Moonshot AI",
  "moonshotai-cn": "Moonshot AI",
  moonshot: "Moonshot AI",
  minimax: "MiniMax",
  "minimax-cn": "MiniMax",
  perplexity: "Perplexity",
  nvidia: "NVIDIA",
  amazon: "Amazon",
  microsoft: "Microsoft",
  nousresearch: "NousResearch",
  "01-ai": "01.AI",
  ai21: "AI21",
  ai21labs: "AI21",
  stepfun: "StepFun",
  "stepfun-ai": "StepFun",
  reka: "Reka",
  rekaai: "Reka",
  xiaomi: "Xiaomi",
  xiaomimimo: "Xiaomi",
  upstage: "Upstage",
  inception: "Inception",
  poolside: "Poolside",
  sakana: "Sakana AI",
  bytedance: "ByteDance",
  "bytedance-seed": "ByteDance",
  tencent: "Tencent",
  baidu: "Baidu",
  meituan: "Meituan",
  openrouter: "OpenRouter",
  "google deepmind": "Google",
  "meta ai": "Meta",
  "deepseek-ai": "DeepSeek",
  cohereforai: "Cohere",
  "mistral-community": "Mistral",
  allenai: "AllenAI",
  tiiuae: "TII",
  abacusai: "Abacus.AI",
  "abacus.ai": "Abacus.AI",
  huggingfaceh4: "HuggingFace",
  "thinking machines": "Thinking Machines",
};

export interface TimeoutBudget {
  readonly signal: AbortSignal;
  remainingMs(): number;
}

/**
 * Create a single shared AbortSignal and remaining-ms budget for multi-step
 * connector invocations so retries/pagination cannot exceed one connector timeout.
 */
export function createTimeoutBudget(timeoutMs: number): TimeoutBudget {
  const safeTimeoutMs = Math.max(1, Math.floor(timeoutMs));
  const deadline = Date.now() + safeTimeoutMs;
  const signal = AbortSignal.timeout(safeTimeoutMs);
  return {
    signal,
    remainingMs: () => Math.max(0, deadline - Date.now()),
  };
}

/**
 * Fetch wrapper with an AbortSignal timeout (default 15s) or shared TimeoutBudget,
 * composed with any caller-supplied AbortSignal.
 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeout: number | TimeoutBudget = 15_000,
): Promise<Response> {
  const timeoutMs =
    typeof timeout === "number" ? timeout : timeout.remainingMs();
  const budgetSignal = typeof timeout === "number" ? undefined : timeout.signal;

  if (options.signal?.aborted) {
    throw options.signal.reason;
  }
  if (budgetSignal?.aborted) {
    throw budgetSignal.reason;
  }
  if (timeoutMs <= 0) {
    throw new DOMException(
      "The operation was aborted due to timeout",
      "TimeoutError",
    );
  }

  const signals: AbortSignal[] = [];
  if (options.signal) {
    signals.push(options.signal);
  }
  signals.push(budgetSignal ?? AbortSignal.timeout(timeoutMs));
  const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

  return fetch(url, {
    ...options,
    signal,
  });
}

function formatSafeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "upstream endpoint";
  }
}

function assertOkResponse(response: Response, url: string): string {
  const label = formatSafeUrl(url);
  if (!response.ok) {
    throw new Error(
      `HTTP ${response.status} ${response.statusText || "Error"} from ${label}`,
    );
  }
  return label;
}

/**
 * Fetch and parse JSON with timeout, status validation, and clean error messages.
 */
export async function fetchJsonWithTimeout<T = unknown>(
  url: string,
  options: RequestInit = {},
  timeout: number | TimeoutBudget = 15_000,
): Promise<T> {
  const response = await fetchWithTimeout(url, options, timeout);
  const label = assertOkResponse(response, url);

  try {
    return (await response.json()) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON payload from ${label}: ${message}`);
  }
}

/** Fetch a text payload with timeout and HTTP status validation. */
export async function fetchTextWithTimeout(
  url: string,
  options: RequestInit = {},
  timeout: number | TimeoutBudget = 15_000,
): Promise<string> {
  const response = await fetchWithTimeout(url, options, timeout);
  assertOkResponse(response, url);
  return response.text();
}

/** Fetch binary bytes with timeout and HTTP status validation. */
export async function fetchBytesWithTimeout(
  url: string,
  options: RequestInit = {},
  timeout: number | TimeoutBudget = 15_000,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const response = await fetchWithTimeout(url, options, timeout);
  assertOkResponse(response, url);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const contentType = response.headers.get("content-type") ?? "";
  return { bytes, contentType };
}

function parseFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return undefined;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function toPositiveFinite(value: unknown): number | undefined {
  const num = parseFiniteNumber(value);
  return num !== undefined && num > 0 ? num : undefined;
}

export function toNonNegativeFinite(value: unknown): number | undefined {
  const num = parseFiniteNumber(value);
  return num !== undefined && num >= 0 ? num : undefined;
}

function roundUsdPer1M(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Normalize paid USD/1M pricing, returning undefined for missing, negative,
 * non-finite, or $0/$0 free-tier entries.
 */
export function buildPaidPricing(
  rawInputPer1M: unknown,
  rawOutputPer1M: unknown,
  hostId?: string,
  isFirstParty?: boolean,
): RawPricing | undefined {
  const input = toNonNegativeFinite(rawInputPer1M);
  const output = toNonNegativeFinite(rawOutputPer1M);
  if (input === undefined || output === undefined) {
    return undefined;
  }
  if (input === 0 && output === 0) {
    return undefined;
  }
  return {
    inputPer1M: roundUsdPer1M(input),
    outputPer1M: roundUsdPer1M(output),
    ...(hostId !== undefined ? { hostId } : {}),
    ...(isFirstParty !== undefined ? { isFirstParty } : {}),
  };
}

/** Normalize an ISO-like date string or YYYY-MM-DD prefix into YYYY-MM-DD. */
export function normalizeIsoDate(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoPrefix) {
    return isoPrefix[1];
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    return undefined;
  }
  return new Date(parsed).toISOString().slice(0, 10);
}

export function normalizeCreatorName(raw: string): string {
  const trimmed = raw.trim().replace(/^~+/, "");
  if (!trimmed) {
    return "Unknown";
  }
  const alias = CREATOR_ALIASES[trimmed.toLowerCase()];
  return alias ?? trimmed;
}

export function isTextCapableOutput(outputModalities: unknown): boolean {
  if (!Array.isArray(outputModalities) || outputModalities.length === 0) {
    return true;
  }
  return outputModalities.some(
    (entry) => typeof entry === "string" && entry.toLowerCase() === "text",
  );
}
