import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CanonicalModel, MetricDefinition } from "@model-compare/shared";
import { ScoreOverridePopover } from "./ScoreOverridePopover.js";

const model: CanonicalModel = {
  id: "m1",
  familyId: "m1",
  name: "Claude 4.5",
  creator: "Anthropic",
  variant: null,
  isOpenWeights: false,
  isCustom: false,
  metrics: {
    gpqa: {
      value: 82.5,
      normalized: 82.5,
      isInherited: false,
      isOverridden: true,
      observations: [
        {
          source: "user_custom",
          rawValue: 82.5,
          unit: "%",
          isUserOverride: true,
          note: "Internal eval",
        },
      ],
    },
  },
};

const metric: MetricDefinition = {
  key: "gpqa",
  label: "GPQA",
  category: "reasoning",
  unit: "%",
  higherIsBetter: true,
  scaleMax: 100,
};

describe("ScoreOverridePopover", () => {
  it("saves an updated score override and clears an existing override", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onClear = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <ScoreOverridePopover
        model={model}
        metric={metric}
        onSave={onSave}
        onClear={onClear}
        onClose={onClose}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Override Score/i), {
      target: { value: "85.2" },
    });
    fireEvent.change(screen.getByLabelText(/Note/i), {
      target: { value: "Re-run with CoT" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Override/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        modelId: "m1",
        metricKey: "gpqa",
        value: 85.2,
        note: "Re-run with CoT",
      });
    });

    fireEvent.click(screen.getByRole("button", { name: /Clear Override/i }));
    await waitFor(() => {
      expect(onClear).toHaveBeenCalledWith("m1", "gpqa");
    });
  });
});
