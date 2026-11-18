import { beforeEach, describe, expect, it, vi } from "vitest";

type ExecFileCallback = (error: (Error & { code?: string; killed?: boolean }) | null, stdout: string, stderr: string) => void;
type FakeCliAnswer = Parameters<ExecFileCallback>;

const answersByCommand = new Map<string, FakeCliAnswer>();
const execFileMock = vi.fn((command: string, _args: string[], _options: object, callback: ExecFileCallback) => {
  const answer = answersByCommand.get(command);
  if (!answer) throw new Error(`test forgot to set an answer for ${command}`);
  callback(...answer);
});
vi.mock("node:child_process", () => ({ execFile: execFileMock }));

const { detectInstalledProviderClis, parseCliVersion } = await import("@/lib/providers/detect-installed-provider-clis");

function errorWith(fields: { code?: string; killed?: boolean; message?: string }) {
  return Object.assign(new Error(fields.message ?? "boom"), fields);
}

describe("parseCliVersion", () => {
  it.each([
    ["2.1.325 (Claude Code)", "2.1.325"],
    ["codex-cli 0.48.0", "0.48.0"],
    ["0.12.0-preview.3\n", "0.12.0-preview.3"],
  ])("reads the version out of %j", (output, expected) => {
    expect(parseCliVersion(output)).toBe(expected);
  });

  it.each(["", "unknown", "v2", "1.2"])("returns null when %j holds no x.y.z version", (output) => {
    expect(parseCliVersion(output)).toBeNull();
  });
});

describe("detectInstalledProviderClis", () => {
  beforeEach(() => {
    answersByCommand.clear();
    execFileMock.mockClear();
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  function byId(results: Awaited<ReturnType<typeof detectInstalledProviderClis>>) {
    return Object.fromEntries(results.map((r) => [r.id, r]));
  }

  it("reports an installed CLI with its version and a missing CLI as not installed, without a problem", async () => {
    answersByCommand.set("claude", [null, "2.1.325 (Claude Code)\n", ""]);
    answersByCommand.set("codex", [errorWith({ code: "ENOENT" }), "", ""]);
    answersByCommand.set("agy", [errorWith({ code: "ENOENT" }), "", ""]);
    answersByCommand.set("gemini", [errorWith({ code: "ENOENT" }), "", ""]);

    const results = byId(await detectInstalledProviderClis());

    expect(results["claude-code"]).toMatchObject({ installed: true, version: "2.1.325", problem: null });
    expect(results.codex).toMatchObject({ installed: false, version: null, problem: null });
    expect(results["antigravity"]).toMatchObject({ installed: false, version: null, problem: null });
  });

  it("reports gemini-cli as not installed, without a problem, when its command is not found", async () => {
    answersByCommand.set("claude", [null, "2.1.325 (Claude Code)", ""]);
    answersByCommand.set("codex", [null, "codex-cli 0.48.0", ""]);
    answersByCommand.set("agy", [null, "1.5.10", ""]);
    answersByCommand.set("gemini", [errorWith({ code: "ENOENT" }), "", ""]);

    const results = byId(await detectInstalledProviderClis());

    expect(results["gemini-cli"]).toMatchObject({
      displayName: "Gemini CLI",
      command: "gemini",
      installed: false,
      version: null,
      problem: null,
    });
  });

  it("runs each CLI as `<command> --version` without a shell and with the timeout", async () => {
    for (const command of ["claude", "codex", "agy", "gemini"]) answersByCommand.set(command, [null, "1.0.0", ""]);

    await detectInstalledProviderClis({}, 1234);

    expect(execFileMock.mock.calls.map(([command, args, options]) => [command, args, options])).toEqual([
      ["claude", ["--version"], { timeout: 1234 }],
      ["codex", ["--version"], { timeout: 1234 }],
      ["agy", ["--version"], { timeout: 1234 }],
      ["gemini", ["--version"], { timeout: 1234 }],
    ]);
  });

  it("runs the user's own command instead of the default and says so", async () => {
    answersByCommand.set("/home/me/bin/claude-wrapper", [null, "2.1.325 (Claude Code)", ""]);
    answersByCommand.set("codex", [errorWith({ code: "ENOENT" }), "", ""]);
    answersByCommand.set("agy", [null, "1.5.9", ""]);
    answersByCommand.set("gemini", [errorWith({ code: "ENOENT" }), "", ""]);

    const results = byId(await detectInstalledProviderClis({ "claude-code": "/home/me/bin/claude-wrapper" }));

    expect(results["claude-code"]).toMatchObject({ command: "/home/me/bin/claude-wrapper", commandSource: "user", installed: true });
    expect(results.antigravity).toMatchObject({ command: "agy", commandSource: "default", version: "1.5.9" });
  });

  it("marks a CLI that hangs past the timeout as unusable and says it timed out", async () => {
    answersByCommand.set("claude", [errorWith({ killed: true }), "", ""]);
    answersByCommand.set("codex", [errorWith({ code: "ENOENT" }), "", ""]);
    answersByCommand.set("agy", [errorWith({ code: "ENOENT" }), "", ""]);
    answersByCommand.set("gemini", [errorWith({ code: "ENOENT" }), "", ""]);

    const results = byId(await detectInstalledProviderClis({}, 50));

    expect(results["claude-code"]).toMatchObject({ installed: false, version: null });
    expect(results["claude-code"].problem).toBe("`claude --version` timed out after 50ms");
    expect(console.warn).toHaveBeenCalledWith(
      "[ProviderDetection] CLI found but did not answer --version",
      expect.objectContaining({ provider: "claude-code" }),
    );
  });

  it("marks a CLI that exits with an error as unusable and keeps the error message", async () => {
    answersByCommand.set("claude", [errorWith({ code: "EACCES", message: "permission denied" }), "", ""]);
    answersByCommand.set("codex", [errorWith({ code: "ENOENT" }), "", ""]);
    answersByCommand.set("agy", [errorWith({ code: "ENOENT" }), "", ""]);
    answersByCommand.set("gemini", [errorWith({ code: "ENOENT" }), "", ""]);

    const results = byId(await detectInstalledProviderClis());

    expect(results["claude-code"]).toMatchObject({ installed: false, problem: "`claude --version` failed: permission denied" });
  });

  it("keeps a CLI as installed but flags unreadable version output", async () => {
    answersByCommand.set("claude", [null, "Welcome! Please log in.", ""]);
    answersByCommand.set("codex", [null, "", "codex-cli 0.48.0"]);
    answersByCommand.set("agy", [errorWith({ code: "ENOENT" }), "", ""]);
    answersByCommand.set("gemini", [errorWith({ code: "ENOENT" }), "", ""]);

    const results = byId(await detectInstalledProviderClis());

    expect(results["claude-code"]).toMatchObject({ installed: true, version: null });
    expect(results["claude-code"].problem).toContain("unrecognised version output");
    expect(results.codex).toMatchObject({ installed: true, version: "0.48.0", problem: null });
  });
});
