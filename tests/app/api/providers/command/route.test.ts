import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ExecFileCallback = (error: (Error & { code?: string }) | null, stdout: string, stderr: string) => void;

const execFileMock = vi.fn<(command: string, args: string[], options: object, callback: ExecFileCallback) => void>();
vi.mock("node:child_process", () => ({ execFile: execFileMock }));

const { PUT } = await import("@/app/api/providers/command/route");

const URL_UNDER_TEST = "http://localhost:3000/api/providers/command";
const KNOWN_COMMANDS = ["claude", "/opt/claude"];

let configHome: string;
let settingsFile: string;
const originalXdgConfigHome = process.env.XDG_CONFIG_HOME;

function putRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(URL_UNDER_TEST, {
    method: "PUT",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  configHome = await mkdtemp(path.join(os.tmpdir(), "synapse-command-route-"));
  settingsFile = path.join(configHome, "synapse-local", "provider-commands.json");
  process.env.XDG_CONFIG_HOME = configHome;

  // "claude" and "/opt/claude" answer --version; any other command is not installed.
  execFileMock.mockReset();
  execFileMock.mockImplementation((command, _args, _options, callback) => {
    if (KNOWN_COMMANDS.includes(command)) callback(null, "2.1.325 (Claude Code)\n", "");
    else callback(Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" }), "", "");
  });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  if (originalXdgConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = originalXdgConfigHome;
  await rm(configHome, { recursive: true, force: true });
});

describe("PUT /api/providers/command request checks", () => {
  it("refuses a request sent from another website with 403 and runs no command", async () => {
    const response = await PUT(putRequest({ providerId: "claude-code", command: "/opt/claude" }, { origin: "https://evil.com" }));

    expect(response.status).toBe(403);
    expect(execFileMock).not.toHaveBeenCalled();
    expect(existsSync(settingsFile)).toBe(false);
  });

  it("refuses a bare PUT without Origin or Sec-Fetch-Site with 403", async () => {
    const bare = new Request(URL_UNDER_TEST, {
      method: "PUT",
      headers: { host: "localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ providerId: "claude-code", command: "/opt/claude" }),
    });
    const response = await PUT(bare);

    expect(response.status).toBe(403);
    expect(execFileMock).not.toHaveBeenCalled();
    expect(existsSync(settingsFile)).toBe(false);
  });

  it("answers 400 for a providerId this app does not know", async () => {
    const response = await PUT(putRequest({ providerId: "gemini", command: "/opt/claude" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Unknown providerId." });
  });

  it("answers 400 for an empty command and saves nothing", async () => {
    const response = await PUT(putRequest({ providerId: "claude-code", command: "" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "The command is empty." });
    expect(existsSync(settingsFile)).toBe(false);
  });
});

describe("PUT /api/providers/command saving a command", () => {
  it("answers 400 and does not save when the command is not found, with a hint to find its full path", async () => {
    const response = await PUT(putRequest({ providerId: "claude-code", command: "nope-cmd" }));
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(400);
    expect(body.error).toContain("type nope-cmd");
    expect(existsSync(settingsFile)).toBe(false);
  });

  it("answers 200 with the detected CLI as user-set and saves the command to the settings file", async () => {
    const response = await PUT(putRequest({ providerId: "claude-code", command: "/opt/claude" }));
    const body = (await response.json()) as { provider: { commandSource: string; command: string; version: string; installed: boolean } };

    expect(response.status).toBe(200);
    expect(body.provider).toMatchObject({ command: "/opt/claude", commandSource: "user", installed: true, version: "2.1.325" });
    expect(JSON.parse(await readFile(settingsFile, "utf8"))).toEqual({ "claude-code": "/opt/claude" });
  });

  it("resets the provider to its default command when the command is null", async () => {
    await PUT(putRequest({ providerId: "claude-code", command: "/opt/claude" }));

    const response = await PUT(putRequest({ providerId: "claude-code", command: null }));
    const body = (await response.json()) as { provider: { commandSource: string; command: string } };

    expect(response.status).toBe(200);
    expect(body.provider).toMatchObject({ command: "claude", commandSource: "default" });
    expect(JSON.parse(await readFile(settingsFile, "utf8"))).toEqual({});
  });
});
