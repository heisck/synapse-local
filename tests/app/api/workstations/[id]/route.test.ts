import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const HEADERS = { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "content-type": "application/json" };
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-ws-patch-"));
  process.env.SYNAPSE_WORKSTATIONS_PATH = path.join(dir, "workstations.json");
  await fs.writeFile(process.env.SYNAPSE_WORKSTATIONS_PATH, JSON.stringify({ version: 1, workstations: [{
    id: "ws-1", name: "Deck", filePath: path.join(dir, "deck.pdf"), format: "pdf", fingerprint: "f".repeat(64),
    pageCount: 10, currentPage: 1, active: true, createdAt: "2026-11-18T00:00:00Z", lastOpenedAt: "2026-11-18T00:00:00Z",
  }] }));
  delete (globalThis as Record<string, unknown>).__synapseLocalWorkstationStore__;
  vi.resetModules();
});

afterEach(async () => {
  delete process.env.SYNAPSE_WORKSTATIONS_PATH;
  delete (globalThis as Record<string, unknown>).__synapseLocalWorkstationStore__;
  await fs.rm(dir, { recursive: true, force: true });
});

async function patch(body: unknown, id = "ws-1", headers: Record<string, string> = HEADERS) {
  const { PATCH } = await import("@/app/api/workstations/[id]/route");
  return PATCH(new Request(`http://127.0.0.1:3000/api/workstations/${id}`, { method: "PATCH", headers, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) });
}

describe("PATCH /api/workstations/[id]", () => {
  it("saves pin, group, provider and model, and keeps them on disk", async () => {
    const res = await patch({ pinned: true, group: "Physiology", providerId: "codex", model: "gpt-6-luna" });
    expect(res.status).toBe(200);
    expect((await res.json()).workstation).toMatchObject({ pinned: true, group: "Physiology", providerId: "codex", model: "gpt-6-luna" });
    const saved = JSON.parse(await fs.readFile(process.env.SYNAPSE_WORKSTATIONS_PATH!, "utf8"));
    expect(saved.workstations[0]).toMatchObject({ pinned: true, group: "Physiology", currentPage: 1 });
  });

  it("accepts everyday punctuation in a group name", async () => {
    const res = await patch({ group: "Kofi's notes, Physiology & Anatomy!" });
    expect(res.status).toBe(200);
    expect((await res.json()).workstation.group).toBe("Kofi's notes, Physiology & Anatomy!");
  });

  it("renames a workstation, trimming the name and keeping its punctuation", async () => {
    const res = await patch({ name: "  COMPILERS SOP – week 3 [draft]  " });
    expect(res.status).toBe(200);
    expect((await res.json()).workstation.name).toBe("COMPILERS SOP – week 3 [draft]");
  });

  it("still moves the page, alone or together with settings", async () => {
    expect((await (await patch({ page: 4, pinned: false })).json()).workstation).toMatchObject({ currentPage: 4, pinned: false });
  });

  it.each([
    ["an unknown field", { color: "red" }, /Unknown workstation setting/],
    ["a non-boolean pin", { pinned: "yes" }, /pinned/],
    ["markup in a group name", { group: "<img src=x>" }, /group/],
    ["a control character in a model id", { model: "haiku\u0000" }, /model/],
    ["a group name over 80 characters", { group: "a".repeat(81) }, /group/],
    ["an empty change", {}, /Nothing to change/],
    ["an empty name", { name: "   " }, /name/],
    ["markup in a name", { name: "<b>x</b>" }, /name/],
    ["a name over 120 characters", { name: "a".repeat(121) }, /name/],
    ["a bad page", { page: 0 }, /page/],
  ])("refuses %s with 400", async (_label, body, message) => {
    const res = await patch(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(message);
  });

  it("answers 404 for an unknown workstation and 403 for another site", async () => {
    expect((await patch({ pinned: true }, "ws-missing")).status).toBe(404);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await patch({ pinned: true }, "ws-1", { ...HEADERS, origin: "https://evil.example" })).status).toBe(403);
  });
});
