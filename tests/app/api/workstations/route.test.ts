import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("workstations API routes", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    delete process.env.SYNAPSE_WORKSTATIONS_PATH;
    delete process.env.SYNAPSE_CACHE_DIR;
    delete (globalThis as Record<string, unknown>).__synapseLocalWorkstationStore__;
    delete (globalThis as Record<string, unknown>).__synapseLocalPageScheduler__;
    delete (globalThis as Record<string, unknown>).__synapseLocalPageCache__;
    delete (globalThis as Record<string, unknown>).__synapseLocalDocHelperClient__;
    vi.restoreAllMocks();
    vi.resetModules();
    while (dirs.length) {
      await fs.rm(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it("creates, activates, processes active page only, rejects cross-site & inactive requests, and deletes cleanly", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-ws-api-"));
    dirs.push(dir);
    const pdf1 = path.join(dir, "deck1.pdf");
    const pdf2 = path.join(dir, "deck2.pdf");
    await fs.writeFile(pdf1, "%PDF-1.4 one");
    await fs.writeFile(pdf2, "%PDF-1.4 two");

    process.env.SYNAPSE_WORKSTATIONS_PATH = path.join(dir, "workstations.json");
    process.env.SYNAPSE_CACHE_DIR = path.join(dir, "cache");

    const inspectDoc = vi.fn(async () => ({
      format: "pdf" as const,
      pageCount: 10,
      fileSizeBytes: 12,
      mtimeMs: 1,
    }));
    const processPage = vi.fn(async (_path: string, page: number) => ({
      page,
      format: "pdf" as const,
      size: { width: 1280, height: 720 },
      mode: "digital-fast" as const,
      lines: [],
      elements: [],
      rawText: `Page ${page}`,
      timingsMs: { totalMs: 4 },
      rssMb: 85,
      peakMb: 90,
      engineVersion: "synapse-local-ocr-v1",
    }));

    (globalThis as Record<string, unknown>).__synapseLocalDocHelperClient__ = {
      inspectDoc,
      processPage,
      renderPage: vi.fn(),
    };

    const { GET: listWs, POST: addWs } = await import("@/app/api/workstations/route");
    const { POST: activateWs } = await import("@/app/api/workstations/[id]/activate/route");
    const { GET: getPage } = await import("@/app/api/workstations/[id]/pages/[page]/route");
    const { DELETE: delWs } = await import("@/app/api/workstations/[id]/route");

    const sameOriginHeaders = {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    };

    const sameOriginGetHeaders = {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "sec-fetch-site": "same-origin",
    };

    // Cross-site GET refusal
    const badGet = await listWs(
      new Request("http://127.0.0.1:3000/api/workstations", {
        headers: { host: "127.0.0.1:3000", "sec-fetch-site": "cross-site" },
      }),
    );
    expect(badGet.status).toBe(403);

    // Cross-site POST refusal
    const badPost = await addWs(
      new Request("http://127.0.0.1:3000/api/workstations", {
        method: "POST",
        headers: { host: "127.0.0.1:3000", "sec-fetch-site": "cross-site", "content-type": "application/json" },
        body: JSON.stringify({ filePath: pdf1 }),
      }),
    );
    expect(badPost.status).toBe(403);

    // Add two workstations (second inactive)
    const r1 = await addWs(
      new Request("http://127.0.0.1:3000/api/workstations", {
        method: "POST",
        headers: sameOriginHeaders,
        body: JSON.stringify({ filePath: pdf1, name: "Deck 1", activate: true }),
      }),
    );
    expect(r1.status).toBe(201);
    const { workstation: ws1 } = (await r1.json()) as { workstation: { id: string } };

    const r2 = await addWs(
      new Request("http://127.0.0.1:3000/api/workstations", {
        method: "POST",
        headers: sameOriginHeaders,
        body: JSON.stringify({ filePath: pdf2, name: "Deck 2", activate: false }),
      }),
    );
    expect(r2.status).toBe(201);
    const { workstation: ws2 } = (await r2.json()) as { workstation: { id: string } };
    expect(processPage).not.toHaveBeenCalled();

    // Inactive workstation page request returns 409 and never runs OCR
    const inactivePage = await getPage(
      new Request(`http://127.0.0.1:3000/api/workstations/${ws2.id}/pages/1`, { headers: sameOriginGetHeaders }),
      { params: Promise.resolve({ id: ws2.id, page: "1" }) },
    );
    expect(inactivePage.status).toBe(409);
    expect(processPage).not.toHaveBeenCalled();

    // Active workstation page request succeeds
    const activePage = await getPage(
      new Request(`http://127.0.0.1:3000/api/workstations/${ws1.id}/pages/3`, { headers: sameOriginGetHeaders }),
      { params: Promise.resolve({ id: ws1.id, page: "3" }) },
    );
    expect(activePage.status).toBe(200);
    expect(processPage).toHaveBeenCalledTimes(1);

    // Activate ws2 and delete ws1
    const act = await activateWs(
      new Request(`http://127.0.0.1:3000/api/workstations/${ws2.id}/activate`, {
        method: "POST",
        headers: sameOriginHeaders,
      }),
      { params: Promise.resolve({ id: ws2.id }) },
    );
    expect(act.status).toBe(200);

    const listed = await (await listWs(new Request("http://127.0.0.1:3000/api/workstations", { headers: sameOriginGetHeaders }))).json();
    expect(listed.activeId).toBe(ws2.id);

    const del = await delWs(
      new Request(`http://127.0.0.1:3000/api/workstations/${ws1.id}`, {
        method: "DELETE",
        headers: sameOriginHeaders,
      }),
      { params: Promise.resolve({ id: ws1.id }) },
    );
    expect(del.status).toBe(200);
  });
});
