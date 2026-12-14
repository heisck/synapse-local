import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sameOrigin = { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "sec-fetch-site": "same-origin" };
const upload = (query: string, body: BodyInit, headers: Record<string, string> = sameOrigin) =>
  new Request(`http://127.0.0.1:3000/api/workstations/upload?${query}`, { method: "POST", headers, body });

describe("POST /api/workstations/upload", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-upload-api-"));
    process.env.SYNAPSE_DOCUMENTS_DIR = path.join(dir, "documents");
    process.env.SYNAPSE_WORKSTATIONS_PATH = path.join(dir, "workstations.json");
    process.env.SYNAPSE_CACHE_DIR = path.join(dir, "cache");
    (globalThis as Record<string, unknown>).__synapseLocalDocHelperClient__ = {
      inspectDoc: vi.fn(async () => ({ format: "pdf" as const, pageCount: 3, fileSizeBytes: 9, mtimeMs: 1 })),
      processPage: vi.fn(async () => { throw new Error("not needed in this test"); }),
      renderPage: vi.fn(),
    };
  });
  afterEach(async () => {
    for (const key of ["SYNAPSE_DOCUMENTS_DIR", "SYNAPSE_WORKSTATIONS_PATH", "SYNAPSE_CACHE_DIR"]) delete process.env[key];
    for (const key of ["__synapseLocalWorkstationStore__", "__synapseLocalPageScheduler__", "__synapseLocalPageCache__", "__synapseLocalDocHelperClient__"]) delete (globalThis as Record<string, unknown>)[key];
    vi.restoreAllMocks();
    vi.resetModules();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("saves the picked file and opens it as the active workstation, named after the file", async () => {
    const { POST } = await import("@/app/api/workstations/upload/route");
    const res = await POST(upload("fileName=Cardiac%20physiology.pdf", "%PDF-1.4 x"));
    expect(res.status).toBe(201);
    const { workstation } = (await res.json()) as { workstation: { name: string; active: boolean; filePath: string } };
    expect(workstation).toMatchObject({ name: "Cardiac physiology", active: true });
    const expectedDocsDir = await fs.realpath(path.join(dir, "documents"));
    expect((await fs.realpath(workstation.filePath)).startsWith(expectedDocsDir)).toBe(true);
  });

  it("guards itself, since the proxy skips it: refuses another website and a tab without the launch cookie, saving nothing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { POST } = await import("@/app/api/workstations/upload/route");
    const evil = await POST(upload("fileName=a.pdf", "%PDF-1.4 x", { host: "127.0.0.1:3000", origin: "https://evil.example" }));
    expect(evil.status).toBe(403);
    vi.stubEnv("SYNAPSE_LAUNCH_TOKEN", "secret-token");
    try {
      expect((await POST(upload("fileName=a.pdf", "%PDF-1.4 x"))).status).toBe(403);
      const withCookie = { ...sameOrigin, cookie: "theme=dark; synapse_launch_3000=secret-token" };
      expect((await POST(upload("fileName=a.pdf", "%PDF-1.4 x", withCookie))).status).toBe(201);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await fs.readdir(path.join(dir, "documents"))).toHaveLength(1);
  });

  it("uses the name the learner typed when there is one", async () => {
    const { POST } = await import("@/app/api/workstations/upload/route");
    const res = await POST(upload("fileName=deck.pdf&name=Week%202", "%PDF-1.4 x"));
    expect(((await res.json()) as { workstation: { name: string } }).workstation.name).toBe("Week 2");
  });

  it("refuses an unsupported type and a missing file name with a clear 400", async () => {
    const { POST } = await import("@/app/api/workstations/upload/route");
    const bad = await POST(upload("fileName=run.sh", "echo"));
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/Unsupported file type/);
    expect((await POST(upload("", "x"))).status).toBe(400);
  });

  it("removes the copy when the document can't be opened", async () => {
    (globalThis as unknown as Record<string, { inspectDoc: unknown }>).__synapseLocalDocHelperClient__.inspectDoc = vi.fn(async () => { throw new Error("corrupt PDF"); });
    const { POST } = await import("@/app/api/workstations/upload/route");
    const res = await POST(upload("fileName=broken.pdf", "not a pdf"));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await fs.readdir(path.join(dir, "documents"))).toEqual([]);
  });
});
