import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildCodexMcpServersOffArgs, listCodexMcpServerNames } from "@/lib/providers/codex/list-codex-mcp-servers-to-turn-off";

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("listCodexMcpServerNames", () => {
  it("names every server the CLI lists, asking the given command", async () => {
    const run = vi.fn(async () => JSON.stringify([{ name: "figma", enabled: true, transport: { type: "streamable_http" } }, { name: "rea", enabled: false }]));

    expect(await listCodexMcpServerNames("/opt/tools/codex", "/home/u/.cache/synapse-local/provider-workdir", run)).toEqual(["figma", "rea"]);
    expect(run).toHaveBeenCalledWith("/opt/tools/codex", "/home/u/.cache/synapse-local/provider-workdir", undefined);
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining("turning off"), expect.objectContaining({ servers: ["figma", "rea"], durationMs: expect.any(Number) }));
  });

  it("cancels a pending listing along with the turn without logging a failed lookup", async () => {
    const controller = new AbortController();
    const listing = listCodexMcpServerNames("codex", undefined, (_cmd, _cwd, signal) =>
      new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason))), controller.signal);
    controller.abort();
    await expect(listing).rejects.toBe(controller.signal.reason);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("is empty when the user has no MCP servers", async () => {
    expect(await listCodexMcpServerNames("codex", undefined, async () => "[]")).toEqual([]);
  });

  it("skips, with a warning, a name that is not safe as a -c key", async () => {
    const run = async () => JSON.stringify([{ name: "ok_one" }, { name: "evil.enabled=true\n-c x" }, { name: 7 }, null]);

    expect(await listCodexMcpServerNames("codex", undefined, run)).toEqual(["ok_one"]);
    expect(console.warn).toHaveBeenCalledTimes(3);
  });

  it("returns nothing and warns with the cause, but not stderr, when the CLI fails or times out", async () => {
    const run = async () => {
      throw Object.assign(new Error("Command failed: codex mcp list --json (timed out)\nstderr: GITHUB_TOKEN=secret-value"), { killed: true, signal: "SIGTERM" });
    };

    expect(await listCodexMcpServerNames("codex", undefined, run)).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("could not list"), expect.objectContaining({ cause: expect.stringContaining("timed out"), killed: true, signal: "SIGTERM" }));
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("secret-value");
  });

  it("returns nothing and warns, without logging the output, when it is not JSON or not a list", async () => {
    expect(await listCodexMcpServerNames("codex", undefined, async () => "TOKEN=secret-value Name  Command\nfigma ...")).toEqual([]);
    expect(await listCodexMcpServerNames("codex", undefined, async () => JSON.stringify({ servers: [{ name: "figma", env: { API_KEY: "secret-value" } }] }))).toEqual([]);
    expect(console.warn).toHaveBeenCalledTimes(2);
    // The listing holds each server's env and headers: none of it reaches the log.
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("secret-value");
  });
});

describe("buildCodexMcpServersOffArgs", () => {
  it("sets enabled=false for each server, in order", () => {
    expect(buildCodexMcpServersOffArgs(["figma", "rea"])).toEqual(["-c", "mcp_servers.figma.enabled=false", "-c", "mcp_servers.rea.enabled=false"]);
  });

  it("adds nothing for no servers", () => {
    expect(buildCodexMcpServersOffArgs([])).toEqual([]);
  });
});
