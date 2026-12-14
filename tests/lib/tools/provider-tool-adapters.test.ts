import { describe, expect, it, vi } from "vitest";
import { buildAntigravityArgs } from "@/lib/providers/antigravity/stream-antigravity-reply";
import { buildClaudeCodeArgs } from "@/lib/providers/claude-code/stream-claude-code-reply";
import { createCodexAppServerHandler } from "@/lib/providers/codex/stream-codex-reply";
import { stripOffVoiceTokens, toSpeakableText } from "@/lib/speech/split-reply-into-speech-chunks";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { antigravityWorkspaceDirectory, buildMcpServerConfig, getToolExecToken, sweepAbandonedRuntimeDirs, toCodexDynamicTools, toMcpToolDefinitions, writeEphemeralMcpConfig } from "@/lib/tools/provider-tool-adapters";

describe("provider tool adapters and off-voice filtering", () => {
  it("exposes matching canonical schemas for Codex dynamicTools and MCP", () => {
    const codex = toCodexDynamicTools();
    const mcp = toMcpToolDefinitions();
    expect(codex.map((t) => t.name)).toEqual(mcp.map((t) => t.name));
    expect(codex.map((t) => t.name)).toEqual([
      "get_workspace_state",
      "get_page_index",
      "show_page",
      "hide_page",
      "set_layout",
      "set_viewport",
      "perceive_page",
      "set_screen_sharing",
      "put_elements",
      "arrange_elements",
      "remove_elements",
      "find_images",
      "find_videos",
      "control_element",
      "end_session",
      "keep_teaching",
    ]);
  });

  it("gives a voice session no box writing and a builder session only box building, and parts only to the voice (phase 8)", () => {
    const voice = toMcpToolDefinitions("voice").map((t) => t.name);
    expect(voice).toEqual(expect.arrayContaining(["show_page", "control_element", "keep_teaching", "build_parts", "show_part"]));
    for (const name of ["put_elements", "arrange_elements", "remove_elements", "find_images", "find_videos"]) expect(voice).not.toContain(name);
    expect(toCodexDynamicTools("builder").map((t) => t.name)).toEqual(["get_workspace_state", "get_page_index", "perceive_page", "put_elements", "find_images", "find_videos"]);
    expect(toMcpToolDefinitions().map((t) => t.name)).not.toContain("build_parts");
  });

  it("tells the tool route who calls through the MCP server's environment, and keeps one Claude config file per role", async () => {
    const voice = await buildMcpServerConfig("ws-test", "http://127.0.0.1:3000", "voice");
    expect(voice.synapse_workspace.env).toMatchObject({ SYNAPSE_TOOL_ROLE: "voice", SYNAPSE_WORKSPACE_SESSION: "ws-test" });
    expect(JSON.parse(voice.synapse_workspace.env.SYNAPSE_MCP_TOOLS_JSON).map((t: { name: string }) => t.name)).toContain("build_parts");
    expect((await buildMcpServerConfig("ws-test")).synapse_workspace.env).not.toHaveProperty("SYNAPSE_TOOL_ROLE");
    const cacheHome = await fs.mkdtemp(path.join(os.tmpdir(), "mcp-role-"));
    vi.stubEnv("XDG_CACHE_HOME", cacheHome);
    try {
      const voicePath = await writeEphemeralMcpConfig("ws-test", "http://127.0.0.1:3000", "voice");
      const builderPath = await writeEphemeralMcpConfig("ws-test", "http://127.0.0.1:3000", "builder");
      expect(voicePath).not.toBe(builderPath);
      const builder = JSON.parse(await fs.readFile(builderPath, "utf8"));
      expect(builder.mcpServers.synapse_workspace.env.SYNAPSE_TOOL_ROLE).toBe("builder");
    } finally {
      vi.unstubAllEnvs();
      await fs.rm(cacheHome, { recursive: true, force: true });
    }
  });

  it("handles Codex item/tool/call in-process when workspaceTools is enabled", async () => {
    const sent: string[] = [];
    const onToolCall = vi.fn(async () => ({ ok: true, result: { displayed: true, page: 12 } }));
    const handler = createCodexAppServerHandler(
      { model: "gpt-5.4-mini", prompt: "Show page 12", workspaceTools: true, onToolCall },
      true,
    );

    // Handshake init -> thread/start must include dynamicTools
    handler(JSON.stringify({ id: 1, result: {} }), (t) => sent.push(t), () => {});
    const threadStart = JSON.parse(sent[0]) as { params: { dynamicTools?: unknown[] } };
    expect(threadStart.params.dynamicTools).toHaveLength(toCodexDynamicTools().length);

    // Server calls show_page tool
    handler(
      JSON.stringify({ id: 99, method: "item/tool/call", params: { tool: "show_page", arguments: { page: 12 } } }),
      (t) => sent.push(t),
      () => {},
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(onToolCall).toHaveBeenCalledWith("show_page", { page: 12 });
    const toolReply = JSON.parse(sent[1]) as { id: number; result: { success: boolean } };
    expect(toolReply.id).toBe(99);
    expect(toolReply.result.success).toBe(true);
  });

  it("adds a tool's pictures to the running Codex turn before its text-only result, since Codex drops tool-result images", async () => {
    const sent: string[] = [];
    const onToolCall = vi.fn(async () => ({ ok: true, result: { images: [{ title: "a" }] }, imageUrl: "data:image/png;base64,AA==", imageUrls: ["data:image/png;base64,BB=="] }));
    const handler = createCodexAppServerHandler({ model: "gpt-6-luna", prompt: "Find a heart", workspaceTools: true, onToolCall }, true);
    handler(JSON.stringify({ id: 7, method: "item/tool/call", params: { tool: "find_images", arguments: { query: "heart" }, threadId: "th", turnId: "tu" } }), (t) => sent.push(t), () => {});
    await new Promise((r) => setTimeout(r, 10));

    const [steer, reply] = sent.map((line) => JSON.parse(line));
    expect(steer).toMatchObject({ id: "synapse-pictures-7", method: "turn/steer", params: { threadId: "th", expectedTurnId: "tu" } });
    expect(steer.params.input).toEqual([
      { type: "text", text: expect.stringMatching(/^\[From Synapse, not the learner: the 2 pictures the find_images tool returned, picture 1 first\.\]$/) },
      { type: "image", url: "data:image/png;base64,AA==" },
      { type: "image", url: "data:image/png;base64,BB==" },
    ]);
    expect(reply.id).toBe(7);
    expect(reply.result.contentItems).toHaveLength(1);
    expect(JSON.parse(reply.result.contentItems[0].text)).toEqual({ images: [{ title: "a" }], pictures: "2 attached in the next message from Synapse, in order" });
  });

  it("keeps the Codex turn going when a pictures steer is refused, and sends no steer without a turn id", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const close = vi.fn();
    const sent: string[] = [];
    const onToolCall = vi.fn(async () => ({ ok: true, result: {}, imageUrl: "data:image/png;base64,AA==" }));
    const handler = createCodexAppServerHandler({ model: "gpt-6-luna", prompt: "x", workspaceTools: true, onToolCall }, true);
    handler(JSON.stringify({ id: "synapse-pictures-7", error: { code: -32600, message: "no active turn" } }), (t) => sent.push(t), close);
    expect(close).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/pictures/), expect.anything());

    handler(JSON.stringify({ id: 8, method: "item/tool/call", params: { tool: "perceive_page", arguments: {} } }), (t) => sent.push(t), close);
    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]).result.contentItems).toEqual([{ type: "inputText", text: "{}" }]);
    warn.mockRestore();
  });

  it("keeps session keys apart that read the same once cleaned, so no session runs with another's tools", async () => {
    const cacheHome = await fs.mkdtemp(path.join(os.tmpdir(), "mcp-keys-"));
    vi.stubEnv("XDG_CACHE_HOME", cacheHome);
    delete (globalThis as Record<string, unknown>).__synapseLocalEphemeralMcpDir__;
    try {
      const [dotted, underscored] = await Promise.all([writeEphemeralMcpConfig("a.b"), writeEphemeralMcpConfig("a_b")]);
      expect(dotted).not.toBe(underscored);
      expect(JSON.parse(await fs.readFile(dotted, "utf8")).mcpServers.synapse_workspace.env.SYNAPSE_WORKSPACE_SESSION).toBe("a.b");
      expect(JSON.parse(await fs.readFile(underscored, "utf8")).mcpServers.synapse_workspace.env.SYNAPSE_WORKSPACE_SESSION).toBe("a_b");
      // Two first turns at once share one private folder.
      expect(path.dirname(dotted)).toBe(path.dirname(underscored));
      const folders = (await fs.readdir(path.join(cacheHome, "synapse-local"))).filter((name) => name.startsWith("mcp-"));
      expect(folders).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
      delete (globalThis as Record<string, unknown>).__synapseLocalEphemeralMcpDir__;
      await fs.rm(cacheHome, { recursive: true, force: true });
    }
  });

  it("makes the private MCP folder again when something removed it while the app ran", async () => {
    const first = (await buildMcpServerConfig("ws-gone")).synapse_workspace.env.SYNAPSE_TOOL_TOKEN_FILE;
    await fs.rm(path.dirname(first), { recursive: true, force: true });
    const again = (await buildMcpServerConfig("ws-gone")).synapse_workspace.env.SYNAPSE_TOOL_TOKEN_FILE;
    expect(again).toBe(first);
    expect(await fs.readFile(again, "utf8")).toBe(getToolExecToken());
  });

  it("configures Claude Code and Antigravity strictly for workspace MCP tools without exposing token in argv", async () => {
    const claudeArgs = buildClaudeCodeArgs({ model: "haiku", mcpConfigPath: "/tmp/mcp.json" });
    expect(claudeArgs).toContain("--mcp-config");
    expect(claudeArgs).toContain("/tmp/mcp.json");
    expect(claudeArgs).toContain("--allowedTools");
    expect(claudeArgs).toContain("mcp__synapse_workspace__*");
    expect(claudeArgs).toContain("--strict-mcp-config");

    const servers = await buildMcpServerConfig("ws-test");
    const agyArgs = buildAntigravityArgs({
      model: "gemini-3-flash",
      mcpServers: servers,
    });
    const settingsIdx = agyArgs.indexOf("--settings");
    const rawSettings = agyArgs[settingsIdx + 1];
    expect(rawSettings).not.toContain(getToolExecToken());
    const settings = JSON.parse(rawSettings) as {
      mcpServers: { synapse_workspace: { env: { SYNAPSE_TOOL_TOKEN_FILE: string } } };
      permissions: { allow: string[]; deny: string[] };
    };
    expect(settings.mcpServers).toBeUndefined();
    const cacheHome = await fs.mkdtemp(path.join(os.tmpdir(), "agy-workdir-"));
    vi.stubEnv("XDG_CACHE_HOME", cacheHome);
    const dir = await antigravityWorkspaceDirectory("ws-test", servers);
    // Same folder for the same session on every turn, so agy can resume and stay warm.
    expect(await antigravityWorkspaceDirectory("ws-test", servers)).toBe(dir);
    vi.unstubAllEnvs();
    expect(dir.startsWith(path.join(cacheHome, "synapse-local", "provider-workdir"))).toBe(true);
    if (process.platform !== "win32") {
      expect((await fs.stat(path.join(dir, ".agents"))).mode & 0o777).toBe(0o700);
    }
    const config = JSON.parse(await fs.readFile(path.join(dir, ".agents", "mcp_config.json"), "utf8"));
    await fs.rm(cacheHome, { recursive: true, force: true });
    expect(config.mcpServers.synapse_workspace.env.SYNAPSE_TOOL_TOKEN_FILE).toBeTruthy();
    expect(settings.permissions.allow).toEqual(["mcp(synapse_workspace/*)"]);
    expect(settings.permissions.deny).toContain("command(*)");
  });

  it("strips inline citation brackets and leaked tool_call tags from spoken speech", () => {
    const raw = "Look at Example 1 [1, 2] (source: page 12). <tool_call>show_page(12)</tool_call>";
    expect(stripOffVoiceTokens(raw).trim()).toBe("Look at Example 1.");
    expect(toSpeakableText(raw)).toBe("Look at Example 1.");
  });
});

describe("sweepAbandonedRuntimeDirs", () => {
  it("removes token folders whose server is gone or that went unused for a day, and keeps live ones and other folders", async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "mcp-sweep-"));
    const make = async (name: string, files: Record<string, string>, ageMs = 0) => {
      await fs.mkdir(path.join(base, name));
      for (const [file, text] of Object.entries(files)) {
        await fs.writeFile(path.join(base, name, file), text);
        const at = new Date(Date.now() - ageMs);
        await fs.utimes(path.join(base, name, file), at, at);
      }
      const at = new Date(Date.now() - ageMs);
      await fs.utimes(path.join(base, name), at, at);
    };
    await make("mcp-live", { "owner-pid": "111", "tool-token": "x" });
    await make("mcp-dead", { "owner-pid": "222", "tool-token": "x" });
    await make("mcp-old-unowned", { "tool-token": "x" }, 2 * 24 * 60 * 60 * 1000);
    await make("mcp-new-unowned", { "tool-token": "x" });
    // Another server has just made its folder and not yet written its owner file (review).
    await make("mcp-just-made", {});
    await make("provider-workdir", {}, 3 * 24 * 60 * 60 * 1000);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await sweepAbandonedRuntimeDirs(base, (pid) => pid === 111)).toBe(2);
    expect((await fs.readdir(base)).sort()).toEqual(["mcp-just-made", "mcp-live", "mcp-new-unowned", "provider-workdir"]);
    expect(info).toHaveBeenCalledWith("[McpRuntimeDir] removed token folders of servers that are gone", { removed: 2 });
    info.mockRestore();
    await fs.rm(base, { recursive: true, force: true });
  });

  it("does nothing when the cache folder does not exist yet", async () => {
    expect(await sweepAbandonedRuntimeDirs(path.join(os.tmpdir(), "no-such-synapse-cache"))).toBe(0);
  });
});
