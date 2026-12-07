import type { CanonicalModel, MetricDefinition } from "@model-compare/shared";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ComparisonMatrix } from "./ComparisonMatrix.js";

function makeModel(
  id: string,
  overrides: Partial<CanonicalModel> = {},
): CanonicalModel {
  return {
    id,
    familyId: id,
    name: id.toUpperCase(),
    creator: "Creator",
    variant: null,
    isOpenWeights: false,
    isCustom: false,
    metrics: {},
    ...overrides,
  };
}

describe("ComparisonMatrix", () => {
  it("filters sparse rows by default, highlights lowerIsBetter winners, shows baseline deltas, and reveals provenance tooltip", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE-bench",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "price",
        label: "Input Price",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
      {
        key: "rare",
        label: "Rare Eval",
        category: "math",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];
    const models: CanonicalModel[] = [
      makeModel("m1", {
        name: "M1",
        creator: "A",
        metrics: {
          swe: {
            value: 70,
            normalized: 70,
            isInherited: false,
            isOverridden: false,
            observations: [
              {
                source: "epoch_ai",
                rawValue: 70,
                unit: "%",
                evaluatedAt: "2026-01-15",
                sourceUrl: "https://epoch.ai",
                isUserOverride: false,
              },
            ],
          },
          price: {
            value: 5,
            normalized: 50,
            isInherited: false,
            isOverridden: false,
            priceRange: { min: 4, max: 6 },
            observations: [],
          },
          rare: {
            value: 55,
            normalized: 55,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel("m2", {
        name: "M2",
        creator: "B",
        isOpenWeights: true,
        metrics: {
          swe: {
            value: 75,
            normalized: 75,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          price: {
            value: 1,
            normalized: 95,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
    ];

    render(
      <ComparisonMatrix
        models={models}
        metrics={metrics}
        baselineModelId="m1"
        showSparse={false}
        normalizedMode={false}
        onPatchScore={vi.fn()}
      />,
    );

    expect(screen.queryByText("Rare Eval")).toBeNull();
    expect(screen.getByText("+5.0")).toBeTruthy();
    expect(screen.getByTestId("cell-price-m2").getAttribute("data-winner")).toBe(
      "true",
    );
    expect(screen.getByTestId("cell-price-m1").getAttribute("data-winner")).toBe(
      "false",
    );
    expect(screen.getByTestId("cell-swe-m2").getAttribute("data-winner")).toBe(
      "true",
    );

    fireEvent.mouseEnter(screen.getByTestId("cell-swe-m1"));
    expect(screen.getByText(/epoch_ai/i)).toBeTruthy();
    expect(screen.getByText(/2026-01-15/)).toBeTruthy();
    const link = screen.getByRole("link", { name: /epoch\.ai/i });
    expect(link.getAttribute("href")).toBe("https://epoch.ai");
    expect(link.getAttribute("rel")).toContain("noreferrer");

    fireEvent.mouseLeave(screen.getByTestId("cell-swe-m1"));
    fireEvent.mouseEnter(screen.getByTestId("cell-price-m1"));
    expect(screen.getByText(/\$4\.00\s*[–-]\s*\$6\.00/)).toBeTruthy();
  });

  it("retains metrics covered by a single model when the pool has fewer than 2 models", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE-bench",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "unmeasured",
        label: "Empty Metric",
        category: "math",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];
    const models = [
      makeModel("solo", {
        name: "Solo Model",
        metrics: {
          swe: {
            value: 64.5,
            normalized: 64.5,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
    ];

    render(
      <ComparisonMatrix
        models={models}
        metrics={metrics}
        baselineModelId={null}
        showSparse={false}
        normalizedMode={false}
        onPatchScore={vi.fn()}
      />,
    );

    expect(screen.getByText("SWE-bench")).toBeTruthy();
    expect(screen.queryByText("Empty Metric")).toBeNull();
    expect(
      screen.getByTestId("cell-swe-solo").getAttribute("data-winner"),
    ).toBe("false");
  });

  it("promotes highest-overlap capability metrics to Core / Shared without duplicating them, supports filtering, search, and collapsing", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE-bench",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "gpqa",
        label: "GPQA Diamond",
        category: "reasoning",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "aime",
        label: "AIME 2025",
        category: "math",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "price",
        label: "Input Price",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
    ];
    const models = [
      makeModel("m1", {
        name: "M1",
        metrics: {
          swe: {
            value: 70,
            normalized: 70,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          gpqa: {
            value: 80,
            normalized: 80,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          aime: {
            value: 60,
            normalized: 60,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          price: {
            value: 2,
            normalized: 80,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel("m2", {
        name: "M2",
        metrics: {
          swe: {
            value: 72,
            normalized: 72,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          gpqa: {
            value: 78,
            normalized: 78,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          aime: {
            value: 65,
            normalized: 65,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          price: {
            value: 4,
            normalized: 60,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel("m3", {
        name: "M3",
        metrics: {
          swe: {
            value: 74,
            normalized: 74,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          gpqa: {
            value: 75,
            normalized: 75,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          price: {
            value: 3,
            normalized: 70,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
    ];

    render(
      <ComparisonMatrix
        models={models}
        metrics={metrics}
        baselineModelId={null}
        showSparse={false}
        normalizedMode={false}
        onPatchScore={vi.fn()}
      />,
    );

    // swe and gpqa are 3/3 overlap -> promoted to Core / Shared once (no duplicate rows)
    expect(screen.getByText("Core / Shared")).toBeTruthy();
    expect(screen.getAllByText("SWE-bench")).toHaveLength(1);
    expect(screen.getAllByText("GPQA Diamond")).toHaveLength(1);
    // aime is 2/3 -> stays in Math section
    expect(screen.getByRole("button", { name: /^Math\s+1$/i })).toBeTruthy();
    expect(screen.getAllByText("AIME 2025")).toHaveLength(1);
    // price is ops -> stays in Cost, Speed & Specs
    expect(
      screen.getByRole("button", { name: /^Cost, Speed & Specs\s+1$/i }),
    ).toBeTruthy();

    // Collapse Core / Shared section
    fireEvent.click(screen.getByRole("button", { name: /Core \/ Shared/i }));
    expect(screen.queryByText("SWE-bench")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Core \/ Shared/i }));
    expect(screen.getByText("SWE-bench")).toBeTruthy();

    // Filter by Math category pill
    fireEvent.click(screen.getByRole("button", { name: /^Math$/i }));
    expect(screen.queryByText("SWE-bench")).toBeNull();
    expect(screen.getByText("AIME 2025")).toBeTruthy();

    // Back to All and search
    fireEvent.click(screen.getByRole("button", { name: /^All$/i }));
    const searchInput = screen.getByLabelText(/Search metrics/i);
    fireEvent.change(searchInput, { target: { value: "gpqa" } });
    expect(screen.getByText("GPQA Diamond")).toBeTruthy();
    expect(screen.queryByText("SWE-bench")).toBeNull();
  });

  it("supports sparse toggle, normalized mode, N/A cells, Edited/Inherited badges, unavailable columns, zero values, and click-to-patch", () => {
    const onToggleSparse = vi.fn();
    const onToggleNormalized = vi.fn();
    const onPatchScore = vi.fn();

    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE-bench",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "price",
        label: "Input Price",
        category: "ops",
        unit: "usd_per_1m",
        higherIsBetter: false,
        scaleMax: null,
      },
      {
        key: "rare",
        label: "Rare Eval",
        category: "math",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];
    const models: CanonicalModel[] = [
      makeModel("m1", {
        name: "Base Model",
        metrics: {
          swe: {
            value: 70,
            normalized: 70,
            isInherited: false,
            isOverridden: true,
            observations: [
              {
                source: "user_custom",
                rawValue: 70,
                unit: "%",
                evaluatedAt: "2026-02-01",
                isUserOverride: true,
                note: "Local verification",
              },
            ],
          },
          price: {
            value: 0,
            normalized: 100,
            isInherited: true,
            isOverridden: false,
            observations: [
              {
                source: "openrouter",
                rawValue: 0,
                unit: "usd_per_1m",
                sourceUrl: "https://openrouter.ai",
                isUserOverride: false,
                note: "Free tier · inherited from family",
              },
            ],
          },
          rare: {
            value: 40,
            normalized: 40,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel("m2", {
        name: "Challenger",
        metrics: {
          swe: {
            value: 65,
            normalized: 65,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          price: {
            value: 2.5,
            normalized: 50,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
    ];

    const { rerender } = render(
      <ComparisonMatrix
        models={models}
        metrics={metrics}
        baselineModelId="m1"
        showSparse={true}
        normalizedMode={false}
        unavailableModelIds={["aa-offline-id"]}
        onToggleSparse={onToggleSparse}
        onToggleNormalized={onToggleNormalized}
        onPatchScore={onPatchScore}
      />,
    );

    // Unavailable placeholder column
    expect(
      screen.getByText(/Unavailable \(source offline \/ missing key\)/i),
    ).toBeTruthy();
    expect(screen.getByText("aa-offline-id")).toBeTruthy();

    // Zero price is rendered as $0.00 (not N/A) and wins over $2.50
    const priceM1 = screen.getByTestId("cell-price-m1");
    expect(within(priceM1).getByText("$0.00")).toBeTruthy();
    expect(priceM1.getAttribute("data-winner")).toBe("true");
    expect(within(priceM1).getByText("Inherited")).toBeTruthy();

    // Edited badge on overridden cell
    const sweM1 = screen.getByTestId("cell-swe-m1");
    expect(within(sweM1).getByText("Edited")).toBeTruthy();

    // Unmeasured rare cell on m2 renders N/A without delta
    const rareM2 = screen.getByTestId("cell-rare-m2");
    expect(within(rareM2).getByText("N/A")).toBeTruthy();

    // Click-to-patch works on both measured and N/A cells
    fireEvent.click(within(rareM2).getByRole("button"));
    expect(onPatchScore).toHaveBeenCalledWith("m2", "rare");

    // Focus opens provenance tooltip with override note
    fireEvent.focus(within(sweM1).getByRole("button"));
    expect(screen.getByText(/Local verification/)).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText(/Local verification/)).toBeNull();

    // Toggle callbacks
    fireEvent.click(screen.getByLabelText(/Show sparse metrics/i));
    expect(onToggleSparse).toHaveBeenCalledWith(false);

    fireEvent.click(
      screen.getByRole("button", { name: /Normalized \(0–100\)/i }),
    );
    expect(onToggleNormalized).toHaveBeenCalledWith(true);

    // Rerender in normalized mode: delta on m2 price should be -50.0 (50 - 100)
    rerender(
      <ComparisonMatrix
        models={models}
        metrics={metrics}
        baselineModelId="m1"
        showSparse={true}
        normalizedMode={true}
        unavailableModelIds={["aa-offline-id"]}
        onToggleSparse={onToggleSparse}
        onToggleNormalized={onToggleNormalized}
        onPatchScore={onPatchScore}
      />,
    );

    const normPriceM2 = screen.getByTestId("cell-price-m2");
    expect(within(normPriceM2).getByText("50.0")).toBeTruthy();
    expect(within(normPriceM2).getByText("-50.0")).toBeTruthy();
  });

  it("handles tied winners vs all-equal rows, uncontrolled toggles, and focus persistence into tooltip links", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE-bench",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "ctx",
        label: "Context Length",
        category: "ops",
        unit: "tokens",
        higherIsBetter: true,
        scaleMax: null,
      },
      {
        key: "rare",
        label: "Rare Math",
        category: "math",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];
    const models: CanonicalModel[] = [
      makeModel("m1", {
        name: "M1",
        metrics: {
          swe: {
            value: 80,
            normalized: 80,
            isInherited: false,
            isOverridden: false,
            observations: [
              {
                source: "livebench",
                rawValue: 80,
                unit: "%",
                sourceUrl: "https://livebench.ai",
                isUserOverride: false,
              },
            ],
          },
          ctx: {
            value: 128_000,
            normalized: 100,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          rare: {
            value: 45,
            normalized: 45,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel("m2", {
        name: "M2",
        metrics: {
          swe: {
            value: 80,
            normalized: 80,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          ctx: {
            value: 128_000,
            normalized: 100,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel("m3", {
        name: "M3",
        metrics: {
          swe: {
            value: 70,
            normalized: 70,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          ctx: {
            value: 128_000,
            normalized: 100,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
    ];

    render(
      <ComparisonMatrix
        models={models}
        metrics={metrics}
        baselineModelId={null}
        showSparse={false}
        normalizedMode={false}
        onPatchScore={vi.fn()}
      />,
    );

    // 2 of 3 tied for best beat the 3rd -> both tied leaders win
    expect(screen.getByTestId("cell-swe-m1").getAttribute("data-winner")).toBe(
      "true",
    );
    expect(screen.getByTestId("cell-swe-m2").getAttribute("data-winner")).toBe(
      "true",
    );
    expect(screen.getByTestId("cell-swe-m3").getAttribute("data-winner")).toBe(
      "false",
    );

    // All-equal row -> no winner highlight
    expect(screen.getByTestId("cell-ctx-m1").getAttribute("data-winner")).toBe(
      "false",
    );
    expect(screen.getByTestId("cell-ctx-m2").getAttribute("data-winner")).toBe(
      "false",
    );
    expect(screen.getByTestId("cell-ctx-m3").getAttribute("data-winner")).toBe(
      "false",
    );

    // Uncontrolled sparse & normalized toggles work locally
    expect(screen.queryByText("Rare Math")).toBeNull();
    fireEvent.click(screen.getByLabelText(/Show sparse metrics/i));
    expect(screen.getByText("Rare Math")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: /Normalized \(0–100\)/i }),
    );
    expect(within(screen.getByTestId("cell-ctx-m1")).getByText("100.0")).toBeTruthy();

    // Focus stays open when moving focus into portaled tooltip link, closes when moving outside
    const sweM1 = screen.getByTestId("cell-swe-m1");
    const cellButton = within(sweM1).getByRole("button");
    fireEvent.focus(cellButton);
    const tooltip = screen.getByRole("tooltip");
    const link = within(tooltip).getByRole("link", { name: /livebench\.ai/i });
    fireEvent.blur(cellButton, { relatedTarget: link });
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.blur(link, { relatedTarget: document.body });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("renders CC-BY / CC-BY-4.0 license labels and fallback attribution links when sourceUrl is omitted", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "gpqa",
        label: "GPQA Diamond",
        category: "reasoning",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
      {
        key: "lb_code",
        label: "LiveBench Coding",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];
    const models = [
      makeModel("m1", {
        name: "M1",
        metrics: {
          gpqa: {
            value: 72,
            normalized: 72,
            isInherited: false,
            isOverridden: false,
            observations: [
              {
                source: "epoch_ai",
                rawValue: 72,
                unit: "%",
                evaluatedAt: "2026-03-01",
                sourceUrl: null,
                isUserOverride: false,
              },
            ],
          },
          lb_code: {
            value: 68,
            normalized: 68,
            isInherited: false,
            isOverridden: false,
            observations: [
              {
                source: "livebench",
                rawValue: 68,
                unit: "%",
                isUserOverride: false,
              },
            ],
          },
        },
      }),
    ];

    render(
      <ComparisonMatrix
        models={models}
        metrics={metrics}
        baselineModelId={null}
        showSparse={false}
        normalizedMode={false}
        onPatchScore={vi.fn()}
      />,
    );

    fireEvent.mouseEnter(screen.getByTestId("cell-gpqa-m1"));
    expect(screen.getByText("CC-BY")).toBeTruthy();
    const epochLink = screen.getByRole("link", { name: /epoch\.ai/i });
    expect(epochLink.getAttribute("href")).toBe("https://epoch.ai/benchmarks");
    expect(epochLink.getAttribute("rel")).toContain("noreferrer");

    fireEvent.mouseLeave(screen.getByTestId("cell-gpqa-m1"));
    fireEvent.mouseEnter(screen.getByTestId("cell-lb_code-m1"));
    expect(screen.getByText("CC-BY-4.0")).toBeTruthy();
    const lbLink = screen.getByRole("link", { name: /livebench\.ai/i });
    expect(lbLink.getAttribute("href")).toBe("https://livebench.ai");
    expect(lbLink.getAttribute("rel")).toContain("noreferrer");
  });

  it("renders unavailable placeholder columns for an all-unavailable pool even when showSparse is false", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE-bench",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];

    render(
      <ComparisonMatrix
        models={[]}
        metrics={metrics}
        baselineModelId={null}
        showSparse={false}
        normalizedMode={false}
        unavailableModelIds={["offline-m1", "offline-m2"]}
        onPatchScore={vi.fn()}
      />,
    );

    expect(
      screen.queryByText(/No metrics match your current filters/i),
    ).toBeNull();
    expect(screen.getByText("offline-m1")).toBeTruthy();
    expect(screen.getByText("offline-m2")).toBeTruthy();
    expect(
      screen.getAllByText(/Unavailable \(source offline \/ missing key\)/i),
    ).toHaveLength(2);
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("portals ProvenanceTooltip outside the bounded overflow-auto table wrapper for sticky headers", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE-bench",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];
    const models = [
      makeModel("m1", {
        name: "M1",
        metrics: {
          swe: {
            value: 74,
            normalized: 74,
            isInherited: false,
            isOverridden: false,
            observations: [
              {
                source: "epoch_ai",
                rawValue: 74,
                unit: "%",
                isUserOverride: false,
              },
            ],
          },
        },
      }),
    ];

    render(
      <ComparisonMatrix
        models={models}
        metrics={metrics}
        baselineModelId={null}
        showSparse={false}
        normalizedMode={false}
        onPatchScore={vi.fn()}
      />,
    );

    const table = screen.getByRole("table");
    const scrollWrapper = table.parentElement!;
    expect(scrollWrapper.className).toContain("overflow-auto");
    expect(scrollWrapper.className).toMatch(/max-h-/);

    const cell = screen.getByTestId("cell-swe-m1");
    fireEvent.mouseEnter(cell);

    const tooltip = screen.getByRole("tooltip");
    expect(scrollWrapper.contains(tooltip)).toBe(false);
    expect(cell.contains(tooltip)).toBe(false);
    expect(tooltip.className).toContain("fixed");

    // Moving pointer from cell to portaled tooltip keeps tooltip open; leaving tooltip closes it
    fireEvent.mouseLeave(cell, { relatedTarget: tooltip });
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.mouseLeave(tooltip, { relatedTarget: document.body });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("aligns column header series color dots with colorByModelId when unavailable pool IDs precede resolved models", () => {
    const metrics: MetricDefinition[] = [
      {
        key: "swe",
        label: "SWE-bench",
        category: "coding",
        unit: "%",
        higherIsBetter: true,
        scaleMax: 100,
      },
    ];
    const models = [
      makeModel("m1", { name: "Model Alpha" }),
      makeModel("m2", { name: "Model Beta" }),
    ];
    const colorByModelId = new Map<string, string>([
      ["offline-0", "#38bdf8"],
      ["m1", "#10b981"],
      ["m2", "#f59e0b"],
    ]);

    render(
      <ComparisonMatrix
        models={models}
        metrics={metrics}
        baselineModelId={null}
        showSparse={true}
        normalizedMode={false}
        unavailableModelIds={["offline-0"]}
        colorByModelId={colorByModelId}
        onPatchScore={vi.fn()}
      />,
    );

    const alphaHeader = screen.getByRole("columnheader", {
      name: /Model Alpha/i,
    });
    const betaHeader = screen.getByRole("columnheader", {
      name: /Model Beta/i,
    });
    const alphaDot = alphaHeader.querySelector(
      "span.rounded-full",
    ) as HTMLElement;
    const betaDot = betaHeader.querySelector(
      "span.rounded-full",
    ) as HTMLElement;

    expect(alphaDot.style.backgroundColor).toBe("rgb(16, 185, 129)");
    expect(betaDot.style.backgroundColor).toBe("rgb(245, 158, 11)");
  });
});
