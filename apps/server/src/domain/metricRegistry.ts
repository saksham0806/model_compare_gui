import type {
  MetricCategory,
  MetricDefinition,
  MetricUnit,
} from "@model-compare/shared";

function pctMetric(
  key: string,
  label: string,
  category: Exclude<MetricCategory, "ops">,
  description?: string,
): MetricDefinition {
  return {
    key,
    label,
    category,
    unit: "%",
    higherIsBetter: true,
    scaleMax: 100,
    ...(description ? { description } : {}),
  };
}

const PRE_REGISTERED_METRICS: readonly MetricDefinition[] = [
  // Ops: Cost, Speed & Limits
  {
    key: "input_price_per_1m",
    label: "Input Price ($/1M)",
    category: "ops",
    unit: "usd_per_1m",
    higherIsBetter: false,
    scaleMax: null,
  },
  {
    key: "output_price_per_1m",
    label: "Output Price ($/1M)",
    category: "ops",
    unit: "usd_per_1m",
    higherIsBetter: false,
    scaleMax: null,
  },
  {
    key: "blended_price_per_1m",
    label: "Blended Price ($/1M)",
    category: "ops",
    unit: "usd_per_1m",
    higherIsBetter: false,
    scaleMax: null,
    description: "3:1 weighted blend (0.75 * input + 0.25 * output)",
  },
  {
    key: "context_length",
    label: "Context Length",
    category: "ops",
    unit: "tokens",
    higherIsBetter: true,
    scaleMax: null,
  },
  {
    key: "max_output_tokens",
    label: "Max Output Tokens",
    category: "ops",
    unit: "tokens",
    higherIsBetter: true,
    scaleMax: null,
  },
  {
    key: "output_speed_tps",
    label: "Output Speed",
    category: "ops",
    unit: "tok_per_s",
    higherIsBetter: true,
    scaleMax: null,
  },
  {
    key: "ttft_seconds",
    label: "Time to First Token",
    category: "ops",
    unit: "seconds",
    higherIsBetter: false,
    scaleMax: null,
  },

  // Coding & Agentic
  pctMetric("swe_bench_verified", "SWE-bench Verified", "coding"),
  pctMetric("livebench_coding", "LiveBench Coding", "coding"),
  pctMetric("livebench_agentic_coding", "LiveBench Agentic Coding", "coding"),
  pctMetric("livebench_long_agentic", "LiveBench Long Agentic", "coding"),
  pctMetric("livebench_browser", "LiveBench Browser", "coding"),
  pctMetric("livebench_design", "LiveBench Design", "coding"),
  {
    key: "aa_coding_index",
    label: "AA Coding Index",
    category: "coding",
    unit: "index",
    higherIsBetter: true,
    scaleMax: null,
  },
  pctMetric("aider_polyglot", "Aider Polyglot", "coding"),
  pctMetric("terminal_bench", "Terminal-Bench", "coding"),
  pctMetric("frontier_swe", "FrontierSWE", "coding"),
  pctMetric("frontier_code", "FrontierCode", "coding"),
  pctMetric("os_world", "OSWorld", "coding"),
  pctMetric("os_world_2", "OSWorld 2", "coding"),
  pctMetric("cybench", "Cybench", "coding"),
  pctMetric("cursorbench", "CursorBench", "coding"),
  pctMetric("scicode", "SciCode", "coding"),
  pctMetric("apex_agents", "APEX Agents", "coding"),
  pctMetric("exploitbench", "ExploitBench", "coding"),
  pctMetric("gso_bench", "GSO Bench", "coding"),
  pctMetric("deepswe", "DeepSWE", "coding"),
  pctMetric("the_agent_company", "TheAgentCompany", "coding"),
  pctMetric("mirrorcode", "MirrorCode", "coding"),
  pctMetric("cad_eval", "CAD-Eval", "coding"),
  pctMetric("posttrainbench", "PostTrainBench", "coding"),

  // Reasoning & Science
  pctMetric("gpqa_diamond", "GPQA Diamond", "reasoning"),
  pctMetric("gpqa", "GPQA (HF Open LLM)", "reasoning"),
  pctMetric("humanitys_last_exam", "Humanity's Last Exam", "reasoning"),
  pctMetric("livebench_reasoning", "LiveBench Reasoning", "reasoning"),
  pctMetric("livebench_research", "LiveBench Research", "reasoning"),
  pctMetric("bbh", "BBH", "reasoning"),
  pctMetric("musr", "MuSR", "reasoning"),
  pctMetric("arc_agi", "ARC-AGI", "reasoning"),
  pctMetric("arc_agi_2", "ARC-AGI-2", "reasoning"),
  pctMetric("critpt", "CritPt", "reasoning"),
  pctMetric("chess_puzzles", "Chess Puzzles", "reasoning"),
  pctMetric("mystery_game_puzzles", "Mystery Game Puzzles", "reasoning"),
  pctMetric("weirdml", "WeirdML", "reasoning"),
  pctMetric("weirdml_v3", "WeirdML v3", "reasoning"),
  pctMetric("balrog", "BALROG", "reasoning"),
  pctMetric("ebr_bench", "EBR Bench", "reasoning"),
  pctMetric("enigma_eval", "EnigmaEval", "reasoning"),
  pctMetric("dtbench", "DTBench", "reasoning"),
  pctMetric("surface_evolver_bench", "Surface Evolver Bench", "reasoning"),
  pctMetric("vpct", "VPCT", "reasoning"),
  pctMetric("furniture_assembly", "Furniture Assembly", "reasoning"),
  pctMetric("spireclimb", "SpireClimb", "reasoning"),

  // Math
  pctMetric("frontier_math", "FrontierMath", "math"),
  pctMetric("frontier_math_v2", "FrontierMath (v2)", "math"),
  pctMetric("frontier_math_tier_4", "FrontierMath Tier 4", "math"),
  pctMetric("frontier_math_tier_4_v2", "FrontierMath Tier 4 (v2)", "math"),
  pctMetric("frontier_math_erdos", "FrontierMath Erdős", "math"),
  pctMetric("aime_2025", "OTIS Mock AIME 2024/2025", "math"),
  pctMetric("math_lvl_5", "MATH Level 5", "math"),
  pctMetric("livebench_math", "LiveBench Math", "math"),
  {
    key: "aa_math_index",
    label: "AA Math Index",
    category: "math",
    unit: "index",
    higherIsBetter: true,
    scaleMax: null,
  },
  pctMetric("proofbench", "ProofBench", "math"),

  // Instruction & General
  pctMetric("livebench_global", "LiveBench Global", "general"),
  pctMetric("livebench_data", "LiveBench Data Analysis", "general"),
  pctMetric("livebench_language", "LiveBench Language", "general"),
  pctMetric("livebench_if", "LiveBench Instruction Following", "general"),
  pctMetric("mmlu_pro", "MMLU-Pro", "general"),
  pctMetric("ifeval", "IFEval", "general"),
  pctMetric("hf_average", "HF Leaderboard Average", "general"),
  {
    key: "aa_intelligence_index",
    label: "AA Intelligence Index",
    category: "general",
    unit: "index",
    higherIsBetter: true,
    scaleMax: null,
  },
  pctMetric("simpleqa_verified", "SimpleQA Verified", "general"),
  pctMetric("simplebench", "SimpleBench", "general"),
  pctMetric("gdpval", "GDPval", "general"),
  pctMetric("fiction_livebench", "Fiction.LiveBench", "general"),
  pctMetric("deepresearch_bench", "DeepResearch Bench", "general"),
  pctMetric("remote_labor_index", "Remote Labor Index", "general"),
  pctMetric("cl_bench", "CL-Bench", "general"),
  pctMetric("cl_bench_life", "CL-Bench Life", "general"),
  pctMetric("blueprint_bench_2", "Blueprint Bench 2", "general"),
  pctMetric("geobench", "GeoBench", "general"),
  pctMetric("gbaeval", "GBAEval", "general"),
];

export const METRIC_REGISTRY: Record<string, MetricDefinition> = Object.fromEntries(
  PRE_REGISTERED_METRICS.map((metric) => [metric.key, metric]),
);

const METRIC_ORDER = new Map<string, number>(
  PRE_REGISTERED_METRICS.map((metric, index) => [metric.key, index]),
);

function inferMetricCategory(key: string, unit: MetricUnit): MetricCategory {
  if (
    unit === "usd_per_1m" ||
    unit === "tokens" ||
    unit === "tok_per_s" ||
    unit === "seconds"
  ) {
    return "ops";
  }
  const lower = key.toLowerCase();
  if (
    /(?:code|coding|swe|agentic|agent|terminal|polyglot|browser|cybench|cursor|scicode|exploit|os_world|design|cad)/.test(
      lower,
    )
  ) {
    return "coding";
  }
  if (/(?:math|aime|proof|erdos|olympiad)/.test(lower)) {
    return "math";
  }
  if (
    /(?:gpqa|hle|reason|arc_agi|puzzle|research|logic|bbh|musr|critpt|weirdml|balrog|enigma)/.test(
      lower,
    )
  ) {
    return "reasoning";
  }
  return "general";
}

function formatMetricLabel(key: string): string {
  return key
    .split("_")
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (lower === "livebench") return "LiveBench";
      if (lower === "aa") return "AA";
      if (lower === "hf") return "HF";
      if (lower === "if") return "IF";
      if (/^v\d+$/i.test(part)) return lower;
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
}

/**
 * Look up a canonical MetricDefinition or dynamically build one for newly
 * appearing upstream benchmarks (e.g., new Epoch AI or LiveBench metrics).
 */
export function resolveMetricDefinition(
  key: string,
  unit: MetricUnit = "%",
): MetricDefinition {
  const existing = METRIC_REGISTRY[key];
  if (existing) {
    return existing;
  }
  return {
    key,
    label: formatMetricLabel(key),
    category: inferMetricCategory(key, unit),
    unit,
    higherIsBetter: unit !== "usd_per_1m" && unit !== "seconds",
    scaleMax: unit === "%" ? 100 : null,
  };
}

/** Sort metric definitions in canonical registry order, with dynamic keys sorted alphabetically after. */
export function sortMetricDefinitions(
  definitions: Iterable<MetricDefinition>,
): MetricDefinition[] {
  return [...definitions].sort((a, b) => {
    const orderA = METRIC_ORDER.get(a.key);
    const orderB = METRIC_ORDER.get(b.key);
    if (orderA !== undefined && orderB !== undefined) {
      return orderA - orderB;
    }
    if (orderA !== undefined) return -1;
    if (orderB !== undefined) return 1;
    return a.key.localeCompare(b.key);
  });
}
