import { describe, expect, it, vi } from "vitest";
import { buildAntigravityArgs } from "@/lib/providers/antigravity/stream-antigravity-reply";
import { buildClaudeCodeArgs } from "@/lib/providers/claude-code/stream-claude-code-reply";
import { createCodexAppServerHandler } from "@/lib/providers/codex/stream-codex-reply";
import { stripOffVoiceTokens, toSpeakableText } from "@/lib/speech/split-reply-into-speech-chunks";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { antigravityWorkspaceDirectory, buildMcpServerConfig, getToolExecToken, toCodexDynamicTools, toMcpToolDefinitions } from "@/lib/tools/provider-tool-adapters";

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
      "control_element",
    ]);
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
    expect((await fs.stat(path.join(dir, ".agents"))).mode & 0o777).toBe(0o700);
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
