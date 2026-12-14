import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let dir: string;

async function writeWorkstations(active: boolean) {
  await fs.writeFile(process.env.SYNAPSE_WORKSTATIONS_PATH!, JSON.stringify({ version: 1, workstations: [{
    id: "ws-1", name: "Deck", filePath: path.join(dir, "deck.pdf"), format: "pdf", fingerprint: "f".repeat(64),
    pageCount: 10, currentPage: 1, active, createdAt: "2026-11-18T00:00:00Z", lastOpenedAt: "2026-11-18T00:00:00Z",
  }] }));
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-open-page-"));
  process.env.SYNAPSE_WORKSTATIONS_PATH = path.join(dir, "workstations.json");
  await writeWorkstations(true);
  delete (globalThis as Record<string, unknown>).__synapseLocalWorkstationStore__;
  vi.resetModules();
});

afterEach(async () => {
  delete process.env.SYNAPSE_WORKSTATIONS_PATH;
  delete (globalThis as Record<string, unknown>).__synapseLocalWorkstationStore__;
  await fs.rm(dir, { recursive: true, force: true });
});

async function open(id: string, page: string) {
  const { openActivePage } = await import("@/lib/workstations/open-active-page");
  return openActivePage({ params: Promise.resolve({ id, page }) }, "Only the active workstation renders pages.");
}

async function errorOf(result: unknown) {
  expect(result).toBeInstanceOf(Response);
  const response = result as Response;
  return { status: response.status, error: ((await response.json()) as { error: string }).error };
}

describe("openActivePage", () => {
  it("returns the active workstation and the page number", async () => {
    const opened = await open("ws-1", "3");
    expect(opened).toMatchObject({ page: 3, workstation: { id: "ws-1", pageCount: 10 } });
  });

  it.each(["0", "-1", "2.5", "abc", ""])("refuses page %j with a 400", async (page) => {
    expect(await errorOf(await open("ws-1", page))).toEqual({ status: 400, error: "Invalid page number." });
  });

  it("refuses a page past the end with the page count", async () => {
    expect(await errorOf(await open("ws-1", "11"))).toEqual({ status: 400, error: "Page 11 exceeds page count (10)." });
  });

  it("answers 404 for an unknown workstation", async () => {
    expect((await errorOf(await open("ws-9", "1"))).status).toBe(404);
  });

  it("answers 409 with the route's message for an inactive workstation", async () => {
    await writeWorkstations(false);
    expect(await errorOf(await open("ws-1", "1"))).toEqual({ status: 409, error: "Only the active workstation renders pages." });
  });
});
