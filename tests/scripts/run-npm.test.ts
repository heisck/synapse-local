import { describe, expect, it } from "vitest";
import { npmSpawnSettings, runNpm } from "../../scripts/run-npm.mjs";

describe("runNpm", () => {
  it("starts npm.cmd through a shell on Windows, where Node refuses to start a .cmd without one", () => {
    expect(npmSpawnSettings("win32")).toEqual({ command: "npm.cmd", shell: true });
    expect(npmSpawnSettings("linux")).toEqual({ command: "npm", shell: false });
  });

  it("refuses an argument a shell could split or run, before starting anything", () => {
    expect(() => runNpm(["install", "-g", "x & calc"], {}, "win32")).toThrow(/not a plain word/);
    expect(() => runNpm(["install", "-g", "a b"], {}, "win32")).toThrow(/not a plain word/);
  });

  it("runs npm with plain arguments", () => {
    expect(runNpm(["--version"], { encoding: "utf8" }).stdout).toMatch(/^\d+\.\d+\.\d+/);
  });
});
