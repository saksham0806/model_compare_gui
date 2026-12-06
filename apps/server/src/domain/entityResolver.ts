import type {
  CanonicalModel,
  CustomModel,
  MetricCell,
  MetricDefinition,
  MetricUnit,
  ScoreObservation,
  ScoreOverride,
  SyncSourceId,
} from "@model-compare/shared";
import {
  normalizeCreatorName,
  type RawModelRecord,
  type RawPricing,
} from "../connectors/types.js";
import {
  resolveMetricDefinition,
  sortMetricDefinitions,
} from "./metricRegistry.js";
import { deriveBlendedPriceCell } from "./normalization.js";

const CREATOR_MATCH_ALIASES: Record<string, string> = {
  alibaba: "qwen",
  qwen: "qwen",
};

const CREATOR_INFERENCE_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\bclaude\b/i, "Anthropic"],
  [/(?:^|\/|\s|-)(?:gpt|chatgpt|o[134](?:$|[-_\s]))/i, "OpenAI"],
  [/\b(?:gemini|gemma|learnlm)\b/i, "Google"],
  [/\bllama\b/i, "Meta"],
  [/\bdeepseek\b/i, "DeepSeek"],
  [/\b(?:qwen|qwq)\b/i, "Qwen"],
  [
    /\b(?:mistral|mixtral|codestral|pixtral|ministral|devstral|magistral)\b/i,
    "Mistral",
  ],
  [/\bgrok\b/i, "xAI"],
  [/\bcommand\b/i, "Cohere"],
  [/\bkimi\b/i, "Moonshot AI"],
  [/\bglm\b/i, "Zhipu AI"],
  [/\bminimax\b/i, "MiniMax"],
  [/\bsonar\b/i, "Perplexity"],
  [/\b(?:nova|ergo)\b/i, "Amazon"],
  [/\bnemotron\b/i, "NVIDIA"],
  [/\bphi\b/i, "Microsoft"],
  [/\bstep\b/i, "StepFun"],
  [/\bmimo\b/i, "Xiaomi"],
  [/\binkling\b/i, "Thinking Machines"],
  [/\byi\b/i, "01.AI"],
];

const LEADING_COMPANY_PREFIXES = [
  "anthropic",
  "openai",
  "google deepmind",
  "google",
  "meta ai",
  "meta",
  "xai",
  "x.ai",
  "alibaba",
  "amazon",
  "microsoft",
  "nvidia",
  "cohere",
  "thinking machines",
  "zhipu ai",
  "z.ai",
  "moonshot ai",
  "01.ai",
  "nousresearch",
] as const;

const KNOWN_FAMILY_PREFIX_BOUNDARIES =
  /\b(qwen|qwq|llama|claude|gpt|gemini|gemma|glm|grok|mistral|deepseek|kimi|minimax|yi|phi|nemotron|nova)(\d)/gi;

const CANONICAL_SLUG_ALIASES: Record<string, string> = {
  "claude-3-5-sonnet-v2": "claude-3-5-sonnet",
  "claude-sonnet-4-0": "claude-4-sonnet",
  "claude-4-0-sonnet": "claude-4-sonnet",
  "claude-opus-4-0": "claude-4-opus",
  "claude-4-0-opus": "claude-4-opus",
};

const MAX_TIER_FAMILIES = /^(?:qwen|qwq|ernie|step|nova|minimax)(?:$|[^a-z])/i;

const BENCHMARK_SOURCE_PRIORITY: Record<SyncSourceId, number> = {
  user_custom: 0,
  epoch_ai: 1,
  livebench: 2,
  huggingface: 3,
  artificial_analysis: 4,
  openrouter: 5,
  models_dev: 6,
};

const DISPLAY_NAME_PRIORITY: Record<SyncSourceId, number> = {
  openrouter: 1,
  models_dev: 2,
  epoch_ai: 3,
  artificial_analysis: 4,
  huggingface: 5,
  livebench: 6,
  user_custom: 7,
};

interface ParsedRecordKey {
  creator: string;
  creatorMatchKey: string;
  baseSlug: string;
  variant: string | null;
  isFreeRoute: boolean;
}

interface IndexedRecord {
  record: RawModelRecord;
  parsed: ParsedRecordKey;
}

interface PricingSelection {
  inputCell: MetricCell;
  outputCell: MetricCell;
  blendedCell: MetricCell;
}

function toCreatorMatchKey(creator: string): string {
  const normalized = normalizeCreatorName(creator);
  const slug = normalized
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return CREATOR_MATCH_ALIASES[slug] ?? (slug || "unknown");
}

function inferCreator(record: RawModelRecord): string {
  const normalized = normalizeCreatorName(record.creator);
  if (normalized !== "Unknown") {
    return normalized;
  }
  for (const candidate of [record.sourceModelId, record.rawName]) {
    for (const [pattern, creator] of CREATOR_INFERENCE_PATTERNS) {
      if (pattern.test(candidate)) {
        return creator;
      }
    }
  }
  return "Unknown";
}

function stripProviderPrefix(raw: string): string {
  let text = raw.trim();
  if (!text) return "";

  if (text.includes("/")) {
    text = text.slice(text.lastIndexOf("/") + 1);
  }
  text = text.replace(/^(?:us|eu|global)\./i, "");
  text = text.replace(
    /^(?:anthropic|openai|google|meta|deepseek|mistral|cohere|amazon)\./i,
    "",
  );
  text = text.replace(/@(?:default|\d{8})$/i, "");
  text = text.replace(/-v\d+:\d+$/i, "");
  return text.trim();
}

function normalizeVariantToken(rawToken: string): string {
  const cleaned = rawToken
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-")
    .replace(/-effort$/i, "");

  if (
    cleaned === "nothinking" ||
    cleaned === "no-thinking" ||
    cleaned === "non-thinking" ||
    cleaned === "no-reasoning"
  ) {
    return "non-thinking";
  }
  if (cleaned === "extra-high" || cleaned === "x-high") {
    return "xhigh";
  }
  if (cleaned === "med") {
    return "medium";
  }
  return cleaned;
}

function extractVariantFromText(
  text: string,
  allowHyphenMax: boolean,
): { base: string; variant: string | null } {
  let working = text.trim();
  if (!working) {
    return { base: "", variant: null };
  }

  // Strip routing-only OpenRouter modifiers (never model variants)
  working = working
    .replace(/:(?:free|batch|nitro|floor|exacto|extended|online)\b/gi, "")
    .replace(/\s*\((?:free|batch|hosted\s+[^)]+)\)\s*$/i, "")
    .trim();

  // 1. Parenthesized/bracketed effort or thinking tags at the end
  const parenMatch = working.match(
    /\s*[\(\[]\s*((?:non[-_\s]?thinking|no[-_\s]?thinking|nothinking|thinking(?:[-_\s]\d+k[-_\s](?:xhigh|high|medium|low|max))?|xhigh|extra[-_\s]?high|high|medium|med|low|max|minimal)(?:[-_\s]+effort)?)\s*[\)\]]\s*$/i,
  );
  if (parenMatch) {
    return {
      base: working.slice(0, parenMatch.index).trim(),
      variant: normalizeVariantToken(parenMatch[1]),
    };
  }

  // 2. Colon-prefixed variant tags (e.g., `:thinking`, `:high`)
  const colonMatch = working.match(
    /:(non[-_]?thinking|no[-_]?thinking|nothinking|thinking|xhigh|high|medium|low|max|minimal)$/i,
  );
  if (colonMatch) {
    return {
      base: working.slice(0, colonMatch.index).trim(),
      variant: normalizeVariantToken(colonMatch[1]),
    };
  }

  // 3. Underscore-prefixed variant tags (Epoch AI convention, e.g., `glm-5.4_max`)
  const underscoreMatch = working.match(
    /_(non[-_]?thinking|no[-_]?thinking|nothinking|thinking|xhigh|high|medium|low|max|minimal)$/i,
  );
  if (underscoreMatch) {
    return {
      base: working.slice(0, underscoreMatch.index).trim(),
      variant: normalizeVariantToken(underscoreMatch[1]),
    };
  }

  // 4. Explicit `-effort` suffix (LiveBench convention, e.g., `-thinking-64k-high-effort`, `-max-effort`)
  const effortMatch = working.match(
    /-(thinking(?:-\d+k)?-(?:xhigh|high|medium|low|max)|xhigh|high|medium|low|max)-effort$/i,
  );
  if (effortMatch) {
    return {
      base: working.slice(0, effortMatch.index).trim(),
      variant: normalizeVariantToken(effortMatch[1]),
    };
  }

  // 5. Hyphen-delimited suffix
  const hyphenMatch = working.match(
    /-(non-thinking|no-thinking|nothinking|thinking|xhigh|high|medium|low|max|minimal)$/i,
  );
  if (hyphenMatch) {
    const token = hyphenMatch[1].toLowerCase();
    const candidateBase = working.slice(0, hyphenMatch.index).trim();
    const isMistralMedium =
      token === "medium" && /\bmistral\b/i.test(candidateBase);
    const isMaxProductTier =
      token === "max" &&
      (!allowHyphenMax || MAX_TIER_FAMILIES.test(candidateBase));

    if (!isMistralMedium && !isMaxProductTier && candidateBase.length > 0) {
      return {
        base: candidateBase,
        variant: normalizeVariantToken(token),
      };
    }
  }

  return { base: working, variant: null };
}

function stripLeadingCompanyPrefix(text: string): string {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  for (const prefix of LEADING_COMPANY_PREFIXES) {
    if (lower.startsWith(prefix)) {
      const rest = trimmed.slice(prefix.length).replace(/^[:\s]+/, "").trim();
      if (rest.length > 0 && /^[:\s]/.test(trimmed.slice(prefix.length))) {
        return rest;
      }
    }
  }
  return trimmed;
}

function normalizeSlug(rawText: string): string {
  let text = stripProviderPrefix(rawText);
  text = stripLeadingCompanyPrefix(text);

  // Strip date snapshots such as `(2026-04-16)`, `-20251101`, `-2025-12-11`
  text = text
    .replace(/\s*\(\s*20\d{2}(?:-\d{2}-\d{2}|\d{4})\s*\)\s*/g, " ")
    .replace(/(?:^|[-_\s])20\d{2}-\d{2}-\d{2}(?=$|[-_\s])/g, "")
    .replace(/(?:^|[-_\s])20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?=$|[-_\s])/g, "");

  // Normalize letter-digit boundary on known model lines (`qwen3.8` -> `qwen-3.8`)
  text = text.replace(KNOWN_FAMILY_PREFIX_BOUNDARIES, "$1-$2");

  let slug = text
    .toLowerCase()
    .replace(/[._\s/:]+/g, "-")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (slug.startsWith("meta-llama-")) {
    slug = slug.slice("meta-".length);
  }
  slug = slug.replace(/-latest$/, "");

  // Canonicalize Anthropic Claude ordering (`claude-sonnet-4-5` <-> `claude-4-5-sonnet`)
  slug = slug.replace(
    /^claude-(sonnet|opus|haiku)-(\d+(?:-\d+)?)(.*)$/,
    "claude-$2-$1$3",
  );

  return CANONICAL_SLUG_ALIASES[slug] ?? slug;
}

function parseRecordKey(record: RawModelRecord): ParsedRecordKey {
  const creator = inferCreator(record);
  const creatorMatchKey = toCreatorMatchKey(creator);
  const isFreeRoute =
    record.source === "openrouter" &&
    record.sourceModelId.toLowerCase().endsWith(":free");

  const strippedId = stripProviderPrefix(record.sourceModelId);
  const rawNameTrimmed = record.rawName.trim();

  // Only treat bare `-max` as an effort variant when it isn't written as part of a product title.
  const allowHyphenMax =
    !rawNameTrimmed || /\(\s*max\s*\)|_max\b|-max-effort\b/i.test(rawNameTrimmed);

  const fromId = extractVariantFromText(strippedId, allowHyphenMax);
  const fromName = extractVariantFromText(rawNameTrimmed, allowHyphenMax);

  let variant: string | null = null;
  if (fromName.variant && fromId.variant) {
    variant =
      fromId.variant.length >= fromName.variant.length
        ? fromId.variant
        : fromName.variant;
  } else {
    variant = fromName.variant ?? fromId.variant;
  }

  const preferRawName =
    record.source === "artificial_analysis" ||
    (record.source === "models_dev" &&
      fromName.base.replace(/[^a-z0-9]/gi, "").length > 0);

  const primaryBase = preferRawName
    ? fromName.base || fromId.base
    : fromId.base || fromName.base;

  const baseSlug = normalizeSlug(primaryBase) || normalizeSlug(fromName.base || fromId.base);

  return {
    creator,
    creatorMatchKey,
    baseSlug,
    variant,
    isFreeRoute,
  };
}

function toCreatorIdSlug(creator: string): string {
  const slug = creator
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "unknown";
}

function extractOpenRouterBaseId(
  sourceModelId: string,
  hasVariant: boolean,
): string {
  const trimmed = sourceModelId.trim().toLowerCase();
  const slashIdx = trimmed.indexOf("/");
  const prefix = slashIdx >= 0 ? trimmed.slice(0, slashIdx + 1) : "";
  const rest = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed;
  const cleanedRoute = rest
    .replace(/:(?:free|batch|nitro|floor|exacto|extended|online)\b/gi, "")
    .trim();
  if (!hasVariant) {
    return `${prefix}${cleanedRoute || rest}`;
  }
  const { base } = extractVariantFromText(cleanedRoute, true);
  return `${prefix}${base || cleanedRoute || rest}`;
}

function chooseFamilyId(
  familyRecords: IndexedRecord[],
  displayCreator: string,
  baseSlug: string,
): string {
  const openRouterRecords = familyRecords
    .filter((entry) => entry.record.source === "openrouter")
    .sort((a, b) => {
      const freeDiff = Number(a.parsed.isFreeRoute) - Number(b.parsed.isFreeRoute);
      if (freeDiff !== 0) return freeDiff;
      const variantDiff =
        Number(a.parsed.variant !== null) - Number(b.parsed.variant !== null);
      return variantDiff;
    });

  if (openRouterRecords.length > 0) {
    const chosen = openRouterRecords[0];
    return extractOpenRouterBaseId(
      chosen.record.sourceModelId,
      chosen.parsed.variant !== null,
    );
  }

  return `${toCreatorIdSlug(displayCreator)}/${baseSlug}`;
}

function isFirstPartyModelsDev(entry: IndexedRecord): boolean {
  return (
    entry.record.source === "models_dev" &&
    entry.record.pricing?.isFirstParty === true
  );
}

function chooseDisplayCreator(
  records: IndexedRecord[],
  baseSlug: string,
): string {
  const isQwenModel = /^qwen|^qwq/i.test(baseSlug);
  const candidates = records
    .map((entry) => ({
      creator: entry.parsed.creator,
      priority: isFirstPartyModelsDev(entry)
        ? 0
        : DISPLAY_NAME_PRIORITY[entry.record.source],
    }))
    .filter((entry) => entry.creator !== "Unknown");

  if (candidates.length === 0) {
    return "Unknown";
  }

  if (isQwenModel && candidates.some((c) => c.creator === "Qwen")) {
    return "Qwen";
  }

  candidates.sort((a, b) => a.priority - b.priority);
  return candidates[0].creator;
}

function cleanDisplayName(rawName: string): string {
  return rawName
    .trim()
    .replace(/\s*\(free\)\s*$/i, "")
    .trim();
}

function looksHumanReadableName(name: string): boolean {
  return /\s/.test(name) || /[A-Z]/.test(name);
}

function chooseDisplayName(
  records: IndexedRecord[],
  variant: string | null,
): string {
  const candidates = records
    .map((entry) => ({
      name: cleanDisplayName(entry.record.rawName),
      isFreeRoute: entry.parsed.isFreeRoute,
      priority: isFirstPartyModelsDev(entry)
        ? 0
        : DISPLAY_NAME_PRIORITY[entry.record.source],
      readable: looksHumanReadableName(cleanDisplayName(entry.record.rawName)),
    }))
    .filter((entry) => entry.name.length > 0);

  candidates.sort((a, b) => {
    if (a.isFreeRoute !== b.isFreeRoute) {
      return Number(a.isFreeRoute) - Number(b.isFreeRoute);
    }
    if (a.readable !== b.readable) {
      return Number(b.readable) - Number(a.readable);
    }
    return a.priority - b.priority;
  });

  const best = candidates[0]?.name ?? records[0]?.record.sourceModelId ?? "Unknown";
  if (variant && extractVariantFromText(best, true).variant === null) {
    return `${best} (${variant})`;
  }
  return best;
}

function chooseIsOpenWeights(records: IndexedRecord[], hfRepoId: string | null): boolean {
  const priority = (entry: IndexedRecord): number => {
    if (isFirstPartyModelsDev(entry)) {
      return 0;
    }
    switch (entry.record.source) {
      case "openrouter":
        return 1;
      case "huggingface":
        return 2;
      case "models_dev":
        return 3;
      case "epoch_ai":
        return 4;
      case "artificial_analysis":
        return 5;
      default:
        return 6;
    }
  };

  const defined = records
    .filter((entry) => typeof entry.record.isOpenWeights === "boolean")
    .sort((a, b) => priority(a) - priority(b));

  if (defined.length > 0) {
    return Boolean(defined[0].record.isOpenWeights);
  }
  return hfRepoId !== null;
}

function chooseNumericSpec(
  records: IndexedRecord[],
  field: "contextLength" | "maxOutputTokens",
): number | null {
  const firstParty = records
    .filter(
      (entry) =>
        isFirstPartyModelsDev(entry) && typeof entry.record[field] === "number",
    )
    .map((entry) => entry.record[field] as number);
  if (firstParty.length > 0) {
    return Math.max(...firstParty);
  }

  const openRouter = records
    .filter(
      (entry) =>
        entry.record.source === "openrouter" &&
        typeof entry.record[field] === "number",
    )
    .sort((a, b) => Number(a.parsed.isFreeRoute) - Number(b.parsed.isFreeRoute))
    .map((entry) => entry.record[field] as number);
  if (openRouter.length > 0) {
    return openRouter[0];
  }

  const modelsDevOther = records
    .filter(
      (entry) =>
        entry.record.source === "models_dev" &&
        typeof entry.record[field] === "number",
    )
    .map((entry) => entry.record[field] as number);
  if (modelsDevOther.length > 0) {
    return Math.max(...modelsDevOther);
  }

  const aa = records
    .filter(
      (entry) =>
        entry.record.source === "artificial_analysis" &&
        typeof entry.record[field] === "number",
    )
    .map((entry) => entry.record[field] as number);
  if (aa.length > 0) {
    return aa[0];
  }

  return null;
}

function chooseReleaseDate(records: IndexedRecord[]): string | null {
  const order: Record<SyncSourceId, number> = {
    epoch_ai: 1,
    models_dev: 2,
    openrouter: 3,
    huggingface: 4,
    artificial_analysis: 5,
    livebench: 6,
    user_custom: 7,
  };
  const dated = records
    .filter(
      (entry) =>
        typeof entry.record.releaseDate === "string" &&
        entry.record.releaseDate.length > 0,
    )
    .sort((a, b) => {
      const prioA = isFirstPartyModelsDev(a) ? 0 : order[a.record.source];
      const prioB = isFirstPartyModelsDev(b) ? 0 : order[b.record.source];
      return prioA - prioB;
    });
  return dated[0]?.record.releaseDate ?? null;
}

function chooseModalities(records: IndexedRecord[]): string[] | undefined {
  const ordered = [...records].sort((a, b) => {
    const prio = (entry: IndexedRecord) =>
      isFirstPartyModelsDev(entry)
        ? 0
        : entry.record.source === "openrouter"
          ? 1
          : 2;
    return prio(a) - prio(b);
  });
  for (const entry of ordered) {
    if (entry.record.modalities && entry.record.modalities.length > 0) {
      return [...entry.record.modalities];
    }
  }
  return undefined;
}

function computeMedian(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 1_000_000) / 1_000_000;
}

function isValidPaidPricing(entry: IndexedRecord): boolean {
  if (entry.parsed.isFreeRoute) {
    return false;
  }
  const pricing = entry.record.pricing;
  if (!pricing) {
    return false;
  }
  if (
    !Number.isFinite(pricing.inputPer1M) ||
    !Number.isFinite(pricing.outputPer1M) ||
    pricing.inputPer1M < 0 ||
    pricing.outputPer1M < 0
  ) {
    return false;
  }
  return !(pricing.inputPer1M === 0 && pricing.outputPer1M === 0);
}

function selectCanonicalPricing(
  records: IndexedRecord[],
): PricingSelection | undefined {
  const catalogEntries = records.filter(
    (entry) =>
      (entry.record.source === "models_dev" ||
        entry.record.source === "openrouter") &&
      isValidPaidPricing(entry),
  );
  const aaEntries = records.filter(
    (entry) =>
      entry.record.source === "artificial_analysis" &&
      isValidPaidPricing(entry),
  );

  const firstParty = catalogEntries.filter(isFirstPartyModelsDev);
  const openRouter = catalogEntries.filter(
    (entry) => entry.record.source === "openrouter",
  );
  const modelsDev = catalogEntries.filter(
    (entry) => entry.record.source === "models_dev",
  );

  let chosenInput: number | undefined;
  let chosenOutput: number | undefined;
  let primaryEntries: IndexedRecord[] = [];
  let isFallbackOnly = false;

  const primaryTier = [firstParty, openRouter, modelsDev].find(
    (tier) => tier.length > 0,
  );
  if (primaryTier) {
    chosenInput = computeMedian(
      primaryTier.map((e) => (e.record.pricing as RawPricing).inputPer1M),
    );
    chosenOutput = computeMedian(
      primaryTier.map((e) => (e.record.pricing as RawPricing).outputPer1M),
    );
    primaryEntries = primaryTier;
  } else if (aaEntries.length > 0) {
    chosenInput = aaEntries[0].record.pricing!.inputPer1M;
    chosenOutput = aaEntries[0].record.pricing!.outputPer1M;
    primaryEntries = aaEntries;
    isFallbackOnly = true;
  } else {
    return undefined;
  }

  const rangePool = isFallbackOnly ? aaEntries : catalogEntries;
  const inputPrices = rangePool.map(
    (e) => (e.record.pricing as RawPricing).inputPer1M,
  );
  const outputPrices = rangePool.map(
    (e) => (e.record.pricing as RawPricing).outputPer1M,
  );
  const minInput = Math.min(...inputPrices);
  const maxInput = Math.max(...inputPrices);
  const minOutput = Math.min(...outputPrices);
  const maxOutput = Math.max(...outputPrices);

  const buildPriceObservations = (kind: "input" | "output"): ScoreObservation[] => {
    const ordered = [
      ...primaryEntries,
      ...rangePool.filter((entry) => !primaryEntries.includes(entry)),
    ];
    return ordered.map((entry) => {
      const pricing = entry.record.pricing as RawPricing;
      const rawValue = kind === "input" ? pricing.inputPer1M : pricing.outputPer1M;
      const noteParts: string[] = [];
      if (pricing.isFirstParty) noteParts.push("First-party");
      if (pricing.hostId) noteParts.push(pricing.hostId);
      if (isFallbackOnly) noteParts.push("Fallback pricing");
      return {
        source: entry.record.source,
        rawValue,
        unit: "usd_per_1m",
        sourceUrl:
          entry.record.source === "openrouter"
            ? "https://openrouter.ai"
            : entry.record.source === "models_dev"
              ? "https://models.dev"
              : "https://artificialanalysis.ai",
        isUserOverride: false,
        ...(noteParts.length > 0 ? { note: noteParts.join(" · ") } : {}),
      };
    });
  };

  const inputCell: MetricCell = {
    value: chosenInput,
    normalized: null,
    isInherited: false,
    isOverridden: false,
    ...(minInput < maxInput
      ? { priceRange: { min: minInput, max: maxInput } }
      : {}),
    observations: buildPriceObservations("input"),
  };
  const outputCell: MetricCell = {
    value: chosenOutput,
    normalized: null,
    isInherited: false,
    isOverridden: false,
    ...(minOutput < maxOutput
      ? { priceRange: { min: minOutput, max: maxOutput } }
      : {}),
    observations: buildPriceObservations("output"),
  };
  const blendedCell = deriveBlendedPriceCell(inputCell, outputCell)!;

  return { inputCell, outputCell, blendedCell };
}

function buildScoreMetrics(
  records: IndexedRecord[],
): Record<string, MetricCell> {
  const byMetric = new Map<
    string,
    Array<{ source: SyncSourceId; observation: ScoreObservation }>
  >();

  for (const entry of records) {
    for (const score of entry.record.scores) {
      if (!Number.isFinite(score.value)) {
        continue;
      }
      const list = byMetric.get(score.metricKey) ?? [];
      list.push({
        source: entry.record.source,
        observation: {
          source: entry.record.source,
          rawValue: score.value,
          unit: score.unit,
          ...(score.evaluatedAt !== undefined
            ? { evaluatedAt: score.evaluatedAt }
            : {}),
          sourceUrl: score.sourceUrl,
          isUserOverride: false,
        },
      });
      byMetric.set(score.metricKey, list);
    }
  }

  const cells: Record<string, MetricCell> = {};
  for (const [metricKey, items] of byMetric.entries()) {
    items.sort((a, b) => {
      const prioDiff =
        BENCHMARK_SOURCE_PRIORITY[a.source] - BENCHMARK_SOURCE_PRIORITY[b.source];
      if (prioDiff !== 0) {
        return prioDiff;
      }
      return (b.observation.evaluatedAt ?? "").localeCompare(
        a.observation.evaluatedAt ?? "",
      );
    });
    cells[metricKey] = {
      value: items[0].observation.rawValue,
      normalized: null,
      isInherited: false,
      isOverridden: false,
      observations: items.map((item) => item.observation),
    };
  }

  return cells;
}

function cloneInheritedCell(sourceCell: MetricCell): MetricCell {
  return {
    value: sourceCell.value,
    normalized: null,
    isInherited: true,
    isOverridden: false,
    ...(sourceCell.priceRange
      ? { priceRange: { ...sourceCell.priceRange } }
      : {}),
    observations: sourceCell.observations.map((obs) => ({
      ...obs,
      note: obs.note ? `${obs.note} · inherited from family` : "inherited from family",
    })),
  };
}

const INHERITABLE_METRIC_KEYS = [
  "input_price_per_1m",
  "output_price_per_1m",
  "blended_price_per_1m",
  "context_length",
  "max_output_tokens",
] as const;

function inheritFamilySpecs(
  variantModel: CanonicalModel,
  baseModel: CanonicalModel,
): CanonicalModel {
  const nextMetrics = { ...variantModel.metrics };
  const variantSuppliedPrice =
    variantModel.metrics.input_price_per_1m !== undefined ||
    variantModel.metrics.output_price_per_1m !== undefined;

  for (const key of INHERITABLE_METRIC_KEYS) {
    if (key === "blended_price_per_1m" && variantSuppliedPrice) {
      continue;
    }
    if (nextMetrics[key] === undefined && baseModel.metrics[key] !== undefined) {
      nextMetrics[key] = cloneInheritedCell(baseModel.metrics[key]);
    }
  }

  const inheritedBlended = deriveBlendedPriceCell(
    nextMetrics.input_price_per_1m,
    nextMetrics.output_price_per_1m,
    nextMetrics.blended_price_per_1m,
  );
  if (inheritedBlended) {
    nextMetrics.blended_price_per_1m = inheritedBlended;
  }

  return {
    ...variantModel,
    isOpenWeights: variantModel.isOpenWeights || baseModel.isOpenWeights,
    contextLength: variantModel.contextLength ?? baseModel.contextLength ?? null,
    maxOutputTokens:
      variantModel.maxOutputTokens ?? baseModel.maxOutputTokens ?? null,
    releaseDate: variantModel.releaseDate ?? baseModel.releaseDate ?? null,
    modalities: variantModel.modalities ?? baseModel.modalities,
    hfRepoId: variantModel.hfRepoId ?? baseModel.hfRepoId ?? null,
    parameterCount: variantModel.parameterCount ?? baseModel.parameterCount ?? null,
    license: variantModel.license ?? baseModel.license ?? null,
    metrics: nextMetrics,
  };
}

function buildSpecCell(
  value: number,
  unit: MetricUnit,
  note: string,
  source: SyncSourceId = "openrouter",
): MetricCell {
  return {
    value,
    normalized: null,
    isInherited: false,
    isOverridden: false,
    observations: [
      {
        source,
        rawValue: value,
        unit,
        isUserOverride: false,
        note,
      },
    ],
  };
}

function buildCanonicalEntity(
  records: IndexedRecord[],
  familyId: string,
  displayCreator: string,
  variant: string | null,
): CanonicalModel {
  const name = chooseDisplayName(records, variant);
  const hfRepoId =
    records.find((entry) => entry.record.hfRepoId)?.record.hfRepoId ?? null;
  const parameterCount =
    records.find((entry) => entry.record.parameterCount !== undefined)?.record
      .parameterCount ?? null;
  const license =
    records.find((entry) => entry.record.license)?.record.license ?? null;
  const isOpenWeights = chooseIsOpenWeights(records, hfRepoId);
  const contextLength = chooseNumericSpec(records, "contextLength");
  const maxOutputTokens = chooseNumericSpec(records, "maxOutputTokens");
  const releaseDate = chooseReleaseDate(records);
  const modalities = chooseModalities(records);

  const metrics: Record<string, MetricCell> = buildScoreMetrics(records);

  const pricing = selectCanonicalPricing(records);
  if (pricing) {
    metrics.input_price_per_1m = pricing.inputCell;
    metrics.output_price_per_1m = pricing.outputCell;
    metrics.blended_price_per_1m = pricing.blendedCell;
  }

  if (contextLength !== null && metrics.context_length === undefined) {
    metrics.context_length = buildSpecCell(
      contextLength,
      "tokens",
      "Catalog spec",
      records.find((e) => e.record.contextLength === contextLength)?.record
        .source ?? "openrouter",
    );
  }
  if (maxOutputTokens !== null && metrics.max_output_tokens === undefined) {
    metrics.max_output_tokens = buildSpecCell(
      maxOutputTokens,
      "tokens",
      "Catalog spec",
      records.find((e) => e.record.maxOutputTokens === maxOutputTokens)?.record
        .source ?? "openrouter",
    );
  }

  return {
    id: `${familyId}::${variant ?? "default"}`,
    familyId,
    name,
    creator: displayCreator,
    variant,
    isOpenWeights,
    isCustom: false,
    ...(hfRepoId ? { hfRepoId } : {}),
    ...(parameterCount !== null ? { parameterCount } : {}),
    ...(license ? { license } : {}),
    ...(contextLength !== null ? { contextLength } : {}),
    ...(maxOutputTokens !== null ? { maxOutputTokens } : {}),
    ...(releaseDate ? { releaseDate } : {}),
    ...(modalities ? { modalities } : {}),
    metrics,
  };
}

function buildCustomPriceCell(
  value: number | null | undefined,
  evaluatedAt: string,
): MetricCell | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  return {
    value,
    normalized: null,
    isInherited: false,
    isOverridden: false,
    observations: [
      {
        source: "user_custom",
        rawValue: value,
        unit: "usd_per_1m",
        evaluatedAt,
        isUserOverride: false,
        note: "Custom model spec",
      },
    ],
  };
}

function buildCustomCanonicalModel(custom: CustomModel): CanonicalModel {
  const metrics: Record<string, MetricCell> = {};
  const specs = custom.specs ?? {};

  const inputPriceCell = buildCustomPriceCell(
    specs.inputPricePer1M,
    custom.createdAt,
  );
  if (inputPriceCell) {
    metrics.input_price_per_1m = inputPriceCell;
  }

  const outputPriceCell = buildCustomPriceCell(
    specs.outputPricePer1M,
    custom.createdAt,
  );
  if (outputPriceCell) {
    metrics.output_price_per_1m = outputPriceCell;
  }

  const blended = deriveBlendedPriceCell(
    metrics.input_price_per_1m,
    metrics.output_price_per_1m,
  );
  if (blended) {
    metrics.blended_price_per_1m = blended;
  }

  if (
    specs.contextLength !== null &&
    specs.contextLength !== undefined &&
    Number.isFinite(specs.contextLength)
  ) {
    metrics.context_length = buildSpecCell(
      specs.contextLength,
      "tokens",
      "Custom model spec",
      "user_custom",
    );
  }
  if (
    specs.maxOutputTokens !== null &&
    specs.maxOutputTokens !== undefined &&
    Number.isFinite(specs.maxOutputTokens)
  ) {
    metrics.max_output_tokens = buildSpecCell(
      specs.maxOutputTokens,
      "tokens",
      "Custom model spec",
      "user_custom",
    );
  }

  return {
    id: custom.id,
    familyId: custom.id,
    name: custom.name,
    creator: normalizeCreatorName(custom.creator),
    variant: custom.variant ?? null,
    isOpenWeights: custom.isOpenWeights,
    isCustom: true,
    ...(specs.contextLength !== undefined ? { contextLength: specs.contextLength } : {}),
    ...(specs.maxOutputTokens !== undefined
      ? { maxOutputTokens: specs.maxOutputTokens }
      : {}),
    ...(specs.releaseDate !== undefined ? { releaseDate: specs.releaseDate } : {}),
    ...(specs.modalities ? { modalities: [...specs.modalities] } : {}),
    metrics,
  };
}

function applyScoreOverride(
  model: CanonicalModel,
  override: ScoreOverride,
): CanonicalModel {
  const existingCell = model.metrics[override.metricKey];
  const metricDef = resolveMetricDefinition(
    override.metricKey,
    existingCell?.observations[0]?.unit ?? "%",
  );
  const overrideObs: ScoreObservation = {
    source: "user_custom",
    rawValue: override.value,
    unit: metricDef.unit,
    evaluatedAt: override.updatedAt,
    isUserOverride: true,
    ...(override.note !== undefined ? { note: override.note } : {}),
  };

  const nextMetrics: Record<string, MetricCell> = {
    ...model.metrics,
    [override.metricKey]: {
      value: override.value,
      normalized: null,
      isInherited: false,
      isOverridden: true,
      ...(existingCell?.priceRange
        ? { priceRange: { ...existingCell.priceRange } }
        : {}),
      observations: [
        overrideObs,
        ...(existingCell?.observations.filter((obs) => !obs.isUserOverride) ??
          []),
      ],
    },
  };

  if (
    override.metricKey === "input_price_per_1m" ||
    override.metricKey === "output_price_per_1m"
  ) {
    const derivedBlended = deriveBlendedPriceCell(
      nextMetrics.input_price_per_1m,
      nextMetrics.output_price_per_1m,
      nextMetrics.blended_price_per_1m,
    );
    if (derivedBlended) {
      nextMetrics.blended_price_per_1m = derivedBlended;
    }
  }

  return {
    ...model,
    ...(override.metricKey === "context_length"
      ? { contextLength: override.value }
      : {}),
    ...(override.metricKey === "max_output_tokens"
      ? { maxOutputTokens: override.value }
      : {}),
    metrics: nextMetrics,
  };
}

function hasCapabilityBenchmarkScore(model: CanonicalModel): boolean {
  for (const [key, cell] of Object.entries(model.metrics)) {
    if (cell.value === null || !Number.isFinite(cell.value)) {
      continue;
    }
    const unit = cell.observations[0]?.unit ?? "%";
    const def = resolveMetricDefinition(key, unit);
    if (def.category !== "ops") {
      return true;
    }
  }
  return false;
}

function mergeUnknownCreatorFamilies(
  familyBuckets: Map<string, IndexedRecord[]>,
): Map<string, IndexedRecord[]> {
  const bySlug = new Map<string, string[]>();
  for (const key of familyBuckets.keys()) {
    const [creatorKey, baseSlug] = key.split("::");
    if (creatorKey !== "unknown") {
      const list = bySlug.get(baseSlug) ?? [];
      list.push(key);
      bySlug.set(baseSlug, list);
    }
  }

  const merged = new Map<string, IndexedRecord[]>();
  for (const [key, records] of familyBuckets.entries()) {
    const [creatorKey, baseSlug] = key.split("::");
    let targetKey = key;
    if (creatorKey === "unknown") {
      const candidates = bySlug.get(baseSlug) ?? [];
      if (candidates.length === 1) {
        targetKey = candidates[0];
      }
    }
    const existing = merged.get(targetKey) ?? [];
    merged.set(targetKey, [...existing, ...records]);
  }
  return merged;
}

/**
 * Resolve raw multi-source model records, user custom models, and user score overrides
 * into canonical models with variant inheritance, pricing precedence, and dynamic
 * metric definitions. Emits `normalized: null` on every `MetricCell`.
 */
export function resolveCatalog(
  records: RawModelRecord[],
  customModels: CustomModel[],
  scoreOverrides: ScoreOverride[],
): { models: CanonicalModel[]; metrics: MetricDefinition[] } {
  const familyBuckets = new Map<string, IndexedRecord[]>();

  for (const record of records) {
    // Exclude OpenRouter async :batch routes so 50%-off batch rates never pollute interactive pricing.
    if (
      record.source === "openrouter" &&
      record.sourceModelId.toLowerCase().endsWith(":batch")
    ) {
      continue;
    }
    const parsed = parseRecordKey(record);
    if (!parsed.baseSlug) {
      continue;
    }
    const familyKey = `${parsed.creatorMatchKey}::${parsed.baseSlug}`;
    const bucket = familyBuckets.get(familyKey) ?? [];
    bucket.push({ record, parsed });
    familyBuckets.set(familyKey, bucket);
  }

  const resolvedFamilies = mergeUnknownCreatorFamilies(familyBuckets);
  const modelsByFamily = new Map<string, CanonicalModel[]>();

  for (const familyRecords of resolvedFamilies.values()) {
    const baseSlug = familyRecords[0].parsed.baseSlug;
    const displayCreator = chooseDisplayCreator(familyRecords, baseSlug);
    const familyId = chooseFamilyId(familyRecords, displayCreator, baseSlug);

    const byVariant = new Map<string, IndexedRecord[]>();
    for (const entry of familyRecords) {
      const variantKey = entry.parsed.variant ?? "__default__";
      const list = byVariant.get(variantKey) ?? [];
      list.push(entry);
      byVariant.set(variantKey, list);
    }

    const baseRecords = byVariant.get("__default__");
    const baseEntity = baseRecords
      ? buildCanonicalEntity(baseRecords, familyId, displayCreator, null)
      : undefined;

    const entities: CanonicalModel[] = [];
    if (baseEntity) {
      entities.push(baseEntity);
    }

    for (const [variantKey, variantRecords] of byVariant.entries()) {
      if (variantKey === "__default__") {
        continue;
      }
      let variantEntity = buildCanonicalEntity(
        variantRecords,
        familyId,
        displayCreator,
        variantKey,
      );
      if (baseEntity) {
        variantEntity = inheritFamilySpecs(variantEntity, baseEntity);
      }
      entities.push(variantEntity);
    }

    modelsByFamily.set(familyId, entities);
  }

  let allModels: CanonicalModel[] = [
    ...Array.from(modelsByFamily.values()).flat(),
    ...customModels.map(buildCustomCanonicalModel),
  ];

  // Apply user score overrides before base-pruning so an overridden base model stays visible.
  if (scoreOverrides.length > 0) {
    const overridesByModelId = new Map<string, ScoreOverride[]>();
    for (const override of scoreOverrides) {
      const list = overridesByModelId.get(override.modelId) ?? [];
      list.push(override);
      overridesByModelId.set(override.modelId, list);
    }
    allModels = allModels.map((model) => {
      const overrides = overridesByModelId.get(model.id);
      if (!overrides) {
        return model;
      }
      return overrides.reduce(applyScoreOverride, model);
    });
  }

  // Prune score-less un-varied base models only when scored variants exist in the same family.
  const familiesWithScoredVariants = new Set<string>();
  for (const model of allModels) {
    if (
      !model.isCustom &&
      model.variant !== null &&
      hasCapabilityBenchmarkScore(model)
    ) {
      familiesWithScoredVariants.add(model.familyId);
    }
  }

  const visibleModels = allModels.filter((model) => {
    if (model.isCustom || model.variant !== null) {
      return true;
    }
    if (!familiesWithScoredVariants.has(model.familyId)) {
      return true;
    }
    return hasCapabilityBenchmarkScore(model);
  });

  visibleModels.sort((a, b) => a.id.localeCompare(b.id));

  const metricDefinitions = new Map<string, MetricDefinition>();
  for (const model of visibleModels) {
    for (const [key, cell] of Object.entries(model.metrics)) {
      if (!metricDefinitions.has(key)) {
        const unit = cell.observations[0]?.unit ?? "%";
        metricDefinitions.set(key, resolveMetricDefinition(key, unit));
      }
    }
  }

  return {
    models: visibleModels,
    metrics: sortMetricDefinitions(metricDefinitions.values()),
  };
}
