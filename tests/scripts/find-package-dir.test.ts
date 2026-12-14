import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findPackageDir, nextBinPath } from "../../scripts/find-package-dir.mjs";

let dir: string;
const install = (at: string, name: string) => {
  fs.mkdirSync(path.join(at, "node_modules", name), { recursive: true });
  fs.writeFileSync(path.join(at, "node_modules", name, "package.json"), "{}");
};

describe("findPackageDir", () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-pkg-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("finds a dependency npx hoisted next to the package, not inside it", () => {
    const pkg = path.join(dir, "node_modules", "synapse-local");
    fs.mkdirSync(pkg, { recursive: true });
    install(dir, "next");
    install(dir, "@ricky0123/vad-web");
    expect(findPackageDir("next", pkg)).toBe(path.join(dir, "node_modules", "next"));
    expect(findPackageDir("@ricky0123/vad-web", pkg)).toBe(path.join(dir, "node_modules", "@ricky0123", "vad-web"));
    expect(nextBinPath(pkg)).toBe(path.join(dir, "node_modules", "next", "dist", "bin", "next"));
  });

  it("prefers the package's own copy over a hoisted one", () => {
    const pkg = path.join(dir, "node_modules", "synapse-local");
    install(pkg, "next");
    install(dir, "next");
    expect(findPackageDir("next", pkg)).toBe(path.join(pkg, "node_modules", "next"));
  });

  it("returns null for a missing package, and nextBinPath says to install", () => {
    expect(findPackageDir("no-such-package-xyz", dir)).toBeNull();
    expect(() => nextBinPath(dir)).toThrow(/run npm ci/);
  });

  it("finds this checkout's own Next", () => {
    expect(fs.existsSync(nextBinPath())).toBe(true);
  });
});
