import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CanonicalModel, PoolPreset } from "@model-compare/shared";
import { POOL_SERIES_COLORS, PoolTray } from "./PoolTray.js";

function makeModel(overrides: Partial<CanonicalModel> = {}): CanonicalModel {
  return {
    id: "m1",
    familyId: "m1",
    name: "Claude 4.5",
    creator: "Anthropic",
    variant: null,
    isOpenWeights: false,
    isCustom: false,
    metrics: {},
    ...overrides,
  };
}

function makePreset(overrides: Partial<PoolPreset> = {}): PoolPreset {
  return {
    id: "pool-1",
    name: "Flagship Mix",
    modelIds: ["m1", "m2"],
    baselineModelId: "m1",
    isActive: true,
    createdAt: "2026-12-06T00:00:00Z",
    updatedAt: "2026-12-06T00:00:00Z",
    ...overrides,
  };
}

describe("PoolTray", () => {
  it("renders unavailable placeholder chip without dropping missing model IDs", () => {
    const onRemoveModel = vi.fn();
    render(
      <PoolTray
        poolIds={["m1", "missing-aa-model"]}
        models={[makeModel()]}
        baselineModelId="m1"
        presets={[]}
        onRemoveModel={onRemoveModel}
        onPinBaseline={vi.fn()}
        onSelectPreset={vi.fn()}
        onSavePreset={vi.fn()}
        onDeletePreset={vi.fn()}
        onClearPool={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/Unavailable \(source offline \/ missing key\)/i),
    ).toBeTruthy();
    expect(screen.getByText(/missing-aa-model/i)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Pin missing-aa-model/i }),
    ).toBeNull();
    fireEvent.click(screen.getByLabelText(/Remove missing-aa-model/i));
    expect(onRemoveModel).toHaveBeenCalledWith("missing-aa-model");
  });

  it("supports baseline pinning, preset management, and clearing the pool", () => {
    const onPinBaseline = vi.fn();
    const onSelectPreset = vi.fn();
    const onSavePreset = vi.fn();
    const onDeletePreset = vi.fn();
    const onClearPool = vi.fn();

    render(
      <PoolTray
        poolIds={["m1", "m2"]}
        models={[
          makeModel({ id: "m1", name: "Claude 4.5", creator: "Anthropic" }),
          makeModel({ id: "m2", name: "GPT-5", creator: "OpenAI" }),
        ]}
        baselineModelId="m1"
        presets={[
          makePreset({ id: "pool-1", name: "Flagship Mix", isActive: true }),
          makePreset({ id: "pool-2", name: "Coding Top 3", isActive: false }),
        ]}
        activePoolId="pool-1"
        onRemoveModel={vi.fn()}
        onPinBaseline={onPinBaseline}
        onSelectPreset={onSelectPreset}
        onSavePreset={onSavePreset}
        onDeletePreset={onDeletePreset}
        onClearPool={onClearPool}
      />,
    );

    expect(POOL_SERIES_COLORS).toHaveLength(10);

    fireEvent.click(screen.getByRole("button", { name: /Pin GPT-5/i }));
    expect(onPinBaseline).toHaveBeenCalledWith("m2");

    fireEvent.click(screen.getByRole("button", { name: /Unpin Claude 4.5/i }));
    expect(onPinBaseline).toHaveBeenCalledWith(null);

    fireEvent.change(screen.getByLabelText(/Load preset/i), {
      target: { value: "pool-2" },
    });
    expect(onSelectPreset).toHaveBeenCalledWith("pool-2");

    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));
    expect(onSavePreset).toHaveBeenCalledWith();

    fireEvent.click(screen.getByRole("button", { name: /Save As/i }));
    fireEvent.change(screen.getByPlaceholderText(/Preset name/i), {
      target: { value: "Reasoning Mix" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Save/i }));
    expect(onSavePreset).toHaveBeenCalledWith("Reasoning Mix");

    fireEvent.click(screen.getByRole("button", { name: /Delete/i }));
    expect(onDeletePreset).toHaveBeenCalledWith("pool-1");

    fireEvent.click(screen.getByRole("button", { name: /Clear/i }));
    expect(onClearPool).toHaveBeenCalledTimes(1);
  });
});
