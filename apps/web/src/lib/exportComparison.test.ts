import { describe, expect, it } from "vitest";
import type { CanonicalModel, MetricDefinition } from "@model-compare/shared";
import {
  exportComparisonToCsv,
  exportComparisonToMarkdown,
} from "./exportComparison.js";

describe("exportComparison", () => {
  it("exports raw scores and literal N/A for missing cells", () => {
    const models: CanonicalModel[] = [
      {
        id: "m1",
        familyId: "m1",
        name: "Model A",
        creator: "C1",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        metrics: {
          gpqa: {
            value: 82.5,
            normalized: 82.5,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
      {
        id: "m2",
        familyId: "m2",
        name: "Model B",
        creator: "C2",
        variant: null,
        isOpenWeights: true,
        isCustom: false,
        metrics: {},
      },
    ];
    const metrics: MetricDefinition[] = [
      {
        key: "gpqa",
        label: "GPQA",
        category: "reasoning",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];
    expect(exportComparisonToCsv(models, metrics)).toContain(
      "GPQA (%),82.5,N/A",
    );
    expect(exportComparisonToMarkdown(models, metrics)).toContain(
      "| GPQA (%) | 82.5 | N/A |",
    );
  });

  it("escapes CSV special characters and Markdown pipes safely", () => {
    const models: CanonicalModel[] = [
      {
        id: "m1",
        familyId: "m1",
        name: 'Alpha, "Pro" | v1',
        creator: "Org",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        metrics: {
          swe_bench: {
            value: 64.2,
            normalized: 64.2,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
    ];
    const metrics: MetricDefinition[] = [
      {
        key: "swe_bench",
        label: "SWE-bench",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];

    const csv = exportComparisonToCsv(models, metrics);
    expect(csv.split("\n")[0]).toBe('Metric,"Alpha, ""Pro"" | v1"');
    expect(csv).toContain("SWE-bench (%),64.2");

    const md = exportComparisonToMarkdown(models, metrics);
    expect(md).toContain('| Metric | Alpha, "Pro" \\| v1 |');
    expect(md).toContain("| --- | --- |");
    expect(md).toContain("| SWE-bench (%) | 64.2 |");
  });
});
