import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CanonicalModel } from "@model-compare/shared";
import { CatalogSidebar, pickDefaultFlagshipPool } from "./CatalogSidebar.js";

function makeModel(
  overrides: Partial<CanonicalModel> & Pick<CanonicalModel, "id" | "name" | "creator">,
): CanonicalModel {
  return {
    familyId: overrides.id,
    variant: null,
    isOpenWeights: false,
    isCustom: false,
    metrics: {},
    ...overrides,
  };
}

describe("CatalogSidebar", () => {
  it("sorts the catalogue by release date, name, or benchmark coverage", () => {
    const models = [
      makeModel({
        id: "old",
        name: "Old model",
        creator: "Provider",
        releaseDate: "2024-01-01",
        metrics: {
          gpqa_diamond: {
            value: 80,
            normalized: 80,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel({ id: "unknown-z", name: "Z unknown", creator: "Provider" }),
      makeModel({
        id: "new-b",
        name: "B new",
        creator: "Provider",
        releaseDate: "2025-01-01",
      }),
      makeModel({
        id: "unknown-a",
        name: "A unknown",
        creator: "Provider",
        releaseDate: "invalid",
      }),
      makeModel({
        id: "new-a",
        name: "A new",
        creator: "Provider",
        releaseDate: "2025-01-01",
      }),
    ];

    render(
      <CatalogSidebar
        models={models}
        poolIds={[]}
        onTogglePool={vi.fn()}
        onSearchHf={vi.fn()}
        onImportHf={vi.fn()}
        onOpenCustomModal={vi.fn()}
      />,
    );

    const names = models.map((model) => model.name);
    const renderedNames = () =>
      screen
        .getAllByText((text) => names.includes(text))
        .map((element) => element.textContent);
    const sortBy = screen.getByLabelText("Sort by");

    expect(renderedNames()).toEqual([
      "A new",
      "B new",
      "Old model",
      "A unknown",
      "Z unknown",
    ]);

    fireEvent.change(sortBy, { target: { value: "name" } });
    expect(renderedNames()).toEqual([
      "A new",
      "A unknown",
      "B new",
      "Old model",
      "Z unknown",
    ]);

    fireEvent.change(sortBy, { target: { value: "default" } });
    expect(renderedNames()).toEqual([
      "Old model",
      "A new",
      "B new",
      "A unknown",
      "Z unknown",
    ]);

    fireEvent.change(sortBy, { target: { value: "release-date" } });
    expect(renderedNames()).toEqual([
      "A new",
      "B new",
      "Old model",
      "A unknown",
      "Z unknown",
    ]);
  });

  it("filters by search/open-weights, toggles pool membership, and seeds up to 4 distinct flagship providers", () => {
    const models: CanonicalModel[] = [
      {
        id: "m1",
        familyId: "m1",
        name: "Claude 4.5",
        creator: "Anthropic",
        variant: null,
        isOpenWeights: false,
        isCustom: false,
        contextLength: 200000,
        releaseDate: "2025-10-01",
        metrics: {
          gpqa_diamond: {
            value: 80,
            normalized: 80,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
      {
        id: "m2",
        familyId: "m2",
        name: "Qwen 3 Coder",
        creator: "Qwen",
        variant: null,
        isOpenWeights: true,
        isCustom: false,
        contextLength: 128000,
        releaseDate: "2025-11-01",
        metrics: {
          swe_bench_verified: {
            value: 70,
            normalized: 70,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      },
    ];
    const onTogglePool = vi.fn();
    render(
      <CatalogSidebar
        models={models}
        poolIds={["m1"]}
        onTogglePool={onTogglePool}
        onSearchHf={vi.fn()}
        onImportHf={vi.fn()}
        onOpenCustomModal={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText(/search/i), {
      target: { value: "Qwen" },
    });
    expect(screen.queryByText("Claude 4.5")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /\+ pool/i }));
    expect(onTogglePool).toHaveBeenCalledWith("m2");
    expect(pickDefaultFlagshipPool(models)).toEqual(["m2", "m1"]);
  });

  it("filters by provider, access, min context, max input price, and has-scores facets", () => {
    const models: CanonicalModel[] = [
      makeModel({
        id: "anthropic-claude",
        name: "Claude Opus 4",
        creator: "Anthropic",
        variant: "high",
        isOpenWeights: false,
        contextLength: 200000,
        metrics: {
          gpqa_diamond: {
            value: 84,
            normalized: 84,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          input_price_per_1m: {
            value: 15,
            normalized: 20,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel({
        id: "deepseek-r1",
        name: "DeepSeek R1",
        creator: "DeepSeek",
        isOpenWeights: true,
        contextLength: 64000,
        metrics: {
          aime_2025: {
            value: 79,
            normalized: 79,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          input_price_per_1m: {
            value: 0.55,
            normalized: 90,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel({
        id: "qwen-unscored",
        name: "Qwen Base",
        creator: "Qwen",
        isOpenWeights: true,
        contextLength: 32000,
        metrics: {
          input_price_per_1m: {
            value: 0.2,
            normalized: 95,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
    ];

    render(
      <CatalogSidebar
        models={models}
        poolIds={[]}
        onTogglePool={vi.fn()}
        onSearchHf={vi.fn()}
        onImportHf={vi.fn()}
        onOpenCustomModal={vi.fn()}
      />,
    );

    // Filter to Open Weights
    fireEvent.change(screen.getByLabelText(/access/i), {
      target: { value: "open" },
    });
    expect(screen.queryByText("Claude Opus 4")).toBeNull();
    expect(screen.getByText("DeepSeek R1")).toBeTruthy();

    // Filter Has Benchmark Scores
    fireEvent.click(screen.getByLabelText(/has benchmark scores/i));
    expect(screen.queryByText("Qwen Base")).toBeNull();
    expect(screen.getByText("DeepSeek R1")).toBeTruthy();

    // Reset and filter by Min Context and Max Input Price
    fireEvent.click(screen.getByRole("button", { name: /reset/i }));
    expect(screen.getByText("Claude Opus 4")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/min context/i), {
      target: { value: "128000" },
    });
    expect(screen.getByText("Claude Opus 4")).toBeTruthy();
    expect(screen.queryByText("DeepSeek R1")).toBeNull();

    fireEvent.change(screen.getByLabelText(/min context/i), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText(/max input price/i), {
      target: { value: "1" },
    });
    expect(screen.queryByText("Claude Opus 4")).toBeNull();
    expect(screen.getByText("DeepSeek R1")).toBeTruthy();

    // Filter by Provider
    fireEvent.change(screen.getByLabelText(/provider/i), {
      target: { value: "Qwen" },
    });
    expect(screen.queryByText("DeepSeek R1")).toBeNull();
    expect(screen.getByText("Qwen Base")).toBeTruthy();
  });

  it("toggles Hugging Face lookup panel, displays results, imports models, and opens custom modal", async () => {
    const hfResult = {
      hfRepoId: "Qwen/Qwen2.5-72B-Instruct",
      rawName: "Qwen2.5-72B-Instruct",
      creator: "Qwen",
      averageScore: 71.4,
      record: {
        source: "huggingface",
        sourceModelId: "Qwen/Qwen2.5-72B-Instruct",
        rawName: "Qwen2.5-72B-Instruct",
        creator: "Qwen",
        scores: [],
      },
    };
    const onSearchHf = vi.fn().mockResolvedValue([hfResult]);
    const onImportHf = vi.fn().mockResolvedValue([]);
    const onOpenCustomModal = vi.fn();

    render(
      <CatalogSidebar
        models={[]}
        poolIds={[]}
        onTogglePool={vi.fn()}
        onSearchHf={onSearchHf}
        onImportHf={onImportHf}
        onOpenCustomModal={onOpenCustomModal}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /lookup on hugging face/i }),
    );
    const hfInput = screen.getByPlaceholderText(/hugging face/i);
    fireEvent.change(hfInput, { target: { value: "Qwen2.5-72B" } });
    fireEvent.submit(hfInput.closest("form")!);

    await waitFor(() => {
      expect(onSearchHf).toHaveBeenCalledWith("Qwen2.5-72B");
      expect(screen.getByText("Qwen/Qwen2.5-72B-Instruct")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /import/i }));
    await waitFor(() => {
      expect(onImportHf).toHaveBeenCalledWith(hfResult);
    });

    fireEvent.click(screen.getByRole("button", { name: /\+ custom model/i }));
    expect(onOpenCustomModal).toHaveBeenCalledTimes(1);
  });

  it("picks up to 4 distinct major providers prioritizing benchmark coverage then newest release date", () => {
    const models: CanonicalModel[] = [
      makeModel({
        id: "openai-old",
        name: "GPT-4o",
        creator: "OpenAI",
        releaseDate: "2024-05-13",
        metrics: {
          gpqa_diamond: {
            value: 53,
            normalized: 53,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel({
        id: "openai-flagship",
        name: "GPT-5",
        creator: "OpenAI",
        releaseDate: "2025-08-01",
        metrics: {
          gpqa_diamond: {
            value: 85,
            normalized: 85,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          swe_bench_verified: {
            value: 74,
            normalized: 74,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel({
        id: "anthropic-flagship",
        name: "Claude 4.5 Sonnet",
        creator: "Anthropic",
        releaseDate: "2025-09-29",
        metrics: {
          gpqa_diamond: {
            value: 83,
            normalized: 83,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          swe_bench_verified: {
            value: 77,
            normalized: 77,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel({
        id: "google-flagship",
        name: "Gemini 2.5 Pro",
        creator: "Google",
        releaseDate: "2025-06-01",
        metrics: {
          gpqa_diamond: {
            value: 84,
            normalized: 84,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          swe_bench_verified: {
            value: 68,
            normalized: 68,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel({
        id: "deepseek-flagship",
        name: "DeepSeek R1",
        creator: "DeepSeek",
        releaseDate: "2025-01-20",
        metrics: {
          gpqa_diamond: {
            value: 72,
            normalized: 72,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
          swe_bench_verified: {
            value: 50,
            normalized: 50,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
      makeModel({
        id: "qwen-flagship",
        name: "Qwen 3 235B",
        creator: "Qwen",
        releaseDate: "2025-04-28",
        metrics: {
          gpqa_diamond: {
            value: 71,
            normalized: 71,
            isInherited: false,
            isOverridden: false,
            observations: [],
          },
        },
      }),
    ];

    expect(pickDefaultFlagshipPool(models)).toEqual([
      "anthropic-flagship",
      "openai-flagship",
      "google-flagship",
      "deepseek-flagship",
    ]);
  });
});
