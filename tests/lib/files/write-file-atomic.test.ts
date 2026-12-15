import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFileAtomic } from "@/lib/files/write-file-atomic";

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "write-file-atomic-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("writeFileAtomic", () => {
  it("creates missing folders and writes the text", async () => {
    const file = path.join(dir, "a", "b", "data.json");
    await writeFileAtomic(file, '{"ok":true}');
    expect(await fs.readFile(file, "utf-8")).toBe('{"ok":true}');
    expect(await fs.readdir(path.dirname(file))).toEqual(["data.json"]);
  });

  it("replaces an existing file whole", async () => {
    const file = path.join(dir, "data.json");
    await fs.writeFile(file, "old text that is longer than the new one");
    await writeFileAtomic(file, "new");
    expect(await fs.readFile(file, "utf-8")).toBe("new");
  });

  it.skipIf(process.platform === "win32")("sets the file and folder permissions it is given", async () => {
    const file = path.join(dir, "private", "secret.json");
    await writeFileAtomic(file, "{}", { mode: 0o600, dirMode: 0o700 });
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
    expect((await fs.stat(path.dirname(file))).mode & 0o777).toBe(0o700);
  });

  it("keeps the old file and leaves no temp file when the rename fails", async () => {
    const file = path.join(dir, "data.json");
    await fs.writeFile(file, "old");
    vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("disk gone"), { code: "EIO" }));
    await expect(writeFileAtomic(file, "new")).rejects.toThrow("disk gone");
    expect(await fs.readFile(file, "utf-8")).toBe("old");
    expect(await fs.readdir(dir)).toEqual(["data.json"]);
  });

  it("retries a transient file lock on Windows without losing the write", async () => {
    const file = path.join(dir, "data.json");
    await fs.writeFile(file, "old");
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    const rename = vi.spyOn(fs, "rename");
    for (const code of ["EPERM", "EACCES", "EBUSY"]) rename.mockRejectedValueOnce(Object.assign(new Error("in use"), { code }));
    await writeFileAtomic(file, "new");
    expect(await fs.readFile(file, "utf-8")).toBe("new");
    expect(await fs.readdir(dir)).toEqual(["data.json"]);
  });

  it("gives up on a persistent Windows lock and leaves only the old file", async () => {
    const file = path.join(dir, "data.json");
    await fs.writeFile(file, "old");
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    const locked = Object.assign(new Error("still in use"), { code: "EPERM" });
    const rename = vi.spyOn(fs, "rename").mockRejectedValue(locked);
    await expect(writeFileAtomic(file, "new")).rejects.toBe(locked);
    expect(rename).toHaveBeenCalledTimes(7);
    expect(await fs.readFile(file, "utf-8")).toBe("old");
    expect(await fs.readdir(dir)).toEqual(["data.json"]);
  });

  it("does not retry a refused rename on other systems, where it is a real permission problem", async () => {
    const rename = vi.spyOn(fs, "rename").mockRejectedValue(Object.assign(new Error("not permitted"), { code: "EPERM" }));
    vi.spyOn(process, "platform", "get").mockReturnValue("linux");
    await expect(writeFileAtomic(path.join(dir, "data.json"), "new")).rejects.toThrow("not permitted");
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it("gives two writes at once their own temp files, so the last rename wins whole", async () => {
    const file = path.join(dir, "data.json");
    await Promise.all([writeFileAtomic(file, "first".repeat(1000)), writeFileAtomic(file, "second".repeat(1000))]);
    expect(["first".repeat(1000), "second".repeat(1000)]).toContain(await fs.readFile(file, "utf-8"));
    expect(await fs.readdir(dir)).toEqual(["data.json"]);
  });
});
