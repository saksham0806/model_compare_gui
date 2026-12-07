import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SyncSourceStatus } from "@model-compare/shared";
import { HeaderBar } from "./HeaderBar.js";

function makeSources(
  overrides: Partial<Record<SyncSourceStatus["id"], Partial<SyncSourceStatus>>> = {},
): SyncSourceStatus[] {
  const base: SyncSourceStatus[] = [
    {
      id: "openrouter",
      label: "OpenRouter",
      state: "ready",
      modelCount: 120,
      benchmarkCount: 0,
      lastSyncedAt: "2026-12-06T00:00:00Z",
      error: null,
      attributionUrl: "https://openrouter.ai",
    },
    {
      id: "models_dev",
      label: "Models.dev",
      state: "ready",
      modelCount: 100,
      benchmarkCount: 0,
      lastSyncedAt: "2026-12-06T00:00:00Z",
      error: null,
      attributionUrl: "https://models.dev",
    },
    {
      id: "epoch_ai",
      label: "Epoch AI",
      state: "ready",
      modelCount: 40,
      benchmarkCount: 12,
      lastSyncedAt: "2026-12-06T00:00:00Z",
      error: null,
      attributionUrl: "https://epoch.ai/benchmarks",
    },
    {
      id: "livebench",
      label: "LiveBench",
      state: "ready",
      modelCount: 55,
      benchmarkCount: 6,
      lastSyncedAt: "2026-12-06T00:00:00Z",
      error: null,
      attributionUrl: "https://livebench.ai",
    },
    {
      id: "huggingface",
      label: "Hugging Face",
      state: "ready",
      modelCount: 200,
      benchmarkCount: 7,
      lastSyncedAt: "2026-12-06T00:00:00Z",
      error: null,
      attributionUrl: "https://huggingface.co",
    },
    {
      id: "artificial_analysis",
      label: "Artificial Analysis",
      state: "pending",
      modelCount: 0,
      benchmarkCount: 0,
      lastSyncedAt: null,
      error: null,
      attributionUrl: "https://artificialanalysis.ai",
    },
  ];
  return base.map((s) => ({ ...s, ...(overrides[s.id] ?? {}) }));
}

describe("HeaderBar", () => {
  it("shows 5/5 Sources Live when AA key is unset and AA is pending", () => {
    render(
      <HeaderBar
        syncSources={makeSources()}
        hasAaApiKey={false}
        theme="dark"
        onToggleTheme={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );
    expect(screen.getByText("5/5 Sources Live")).toBeTruthy();
  });

  it("shows 6/6 Sources Live when AA key is configured and ready", () => {
    render(
      <HeaderBar
        syncSources={makeSources({
          artificial_analysis: { state: "ready", modelCount: 80, benchmarkCount: 4 },
        })}
        hasAaApiKey={true}
        theme="dark"
        onToggleTheme={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );
    expect(screen.getByText("6/6 Sources Live")).toBeTruthy();
  });

  it("renders Syncing and Error states accurately and triggers header actions", () => {
    const onToggleTheme = vi.fn();
    const onOpenSettings = vi.fn();
    const onExportCsv = vi.fn();
    const onExportMarkdown = vi.fn();

    const { rerender } = render(
      <HeaderBar
        syncSources={makeSources({
          epoch_ai: { state: "syncing" },
          livebench: { state: "pending" },
        })}
        hasAaApiKey={false}
        theme="dark"
        poolCount={3}
        onToggleTheme={onToggleTheme}
        onOpenSettings={onOpenSettings}
        onExportCsv={onExportCsv}
        onExportMarkdown={onExportMarkdown}
      />,
    );
    expect(screen.getByText("Syncing 3/5...")).toBeTruthy();

    rerender(
      <HeaderBar
        syncSources={makeSources({
          epoch_ai: { state: "error", error: "Timeout" },
        })}
        hasAaApiKey={false}
        theme="light"
        poolCount={3}
        onToggleTheme={onToggleTheme}
        onOpenSettings={onOpenSettings}
        onExportCsv={onExportCsv}
        onExportMarkdown={onExportMarkdown}
      />,
    );
    expect(screen.getByText("4/5 Live · 1 Error")).toBeTruthy();

    fireEvent.click(screen.getByText("4/5 Live · 1 Error"));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /theme/i }));
    expect(onToggleTheme).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /export/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /csv/i }));
    expect(onExportCsv).toHaveBeenCalledTimes(1);
  });
});
