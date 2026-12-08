import { afterEach, describe, expect, it, vi } from "vitest";
import { createPublicWorkbench } from "./publicWorkbench.js";

describe("public workbench", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("keeps saved pools in the browser and uses the hosted API only for upstream data", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ records: [] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = createPublicWorkbench();
    const created = await first.request("/api/pools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "My models", modelIds: [] }),
    });
    expect(created.status).toBe(201);

    const second = createPublicWorkbench();
    const saved = await second.request("/api/pools");
    expect((await saved.json()).pools).toEqual([
      expect.objectContaining({ name: "My models", modelIds: [] }),
    ]);
    expect(fetchMock).toHaveBeenCalled();
    expect(fetchMock.mock.calls.every(([url]) =>
      String(url).startsWith("/api/upstream?source="),
    )).toBe(true);
  });

  it("keeps a usable in-memory workspace when browser storage is denied", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ records: [] })));
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new DOMException("Access denied", "SecurityError");
      },
    });

    const workbench = createPublicWorkbench();
    const created = await workbench.request("/api/pools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Temporary", modelIds: [] }),
    });
    expect(created.status).toBe(201);
    const saved = await workbench.request("/api/pools");
    expect((await saved.json()).pools).toEqual([
      expect.objectContaining({ name: "Temporary" }),
    ]);
  });
});
