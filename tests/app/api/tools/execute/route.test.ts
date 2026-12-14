import { describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/tools/execute/route";
import { getToolExecToken } from "@/lib/tools/provider-tool-adapters";

describe("POST /api/tools/execute", () => {
  it("rejects non-loopback hosts and invalid tokens, and executes valid requests with the session token", async () => {
    const badHost = await POST(
      new Request("http://evil.example/api/tools/execute", {
        method: "POST",
        headers: { host: "evil.example", "x-synapse-tool-token": getToolExecToken() },
        body: JSON.stringify({ name: "hide_page" }),
      }),
    );
    expect(badHost.status).toBe(403);

    const badToken = await POST(
      new Request("http://127.0.0.1:3000/api/tools/execute", {
        method: "POST",
        headers: { host: "127.0.0.1:3000", "x-synapse-tool-token": "wrong" },
        body: JSON.stringify({ name: "hide_page" }),
      }),
    );
    expect(badToken.status).toBe(401);

    const ok = await POST(
      new Request("http://127.0.0.1:3000/api/tools/execute", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          "content-type": "application/json",
          "x-synapse-tool-token": getToolExecToken(),
        },
        body: JSON.stringify({ sessionKey: "test-exec", name: "set_screen_sharing", arguments: { enabled: true } }),
      }),
    );
    expect(ok.status).toBe(200);
    const json = (await ok.json()) as { ok: boolean; result: { screenSharingEnabled: boolean } };
    expect(json.ok).toBe(true);
    expect(json.result.screenSharingEnabled).toBe(true);
  });

  it("runs a call as the role its MCP server names, and ignores a role it does not know (phase 8)", async () => {
    const call = (role: unknown) => POST(new Request("http://127.0.0.1:3000/api/tools/execute", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", "content-type": "application/json", "x-synapse-tool-token": getToolExecToken() },
      body: JSON.stringify({ sessionKey: "test-exec-role", name: "set_screen_sharing", arguments: { enabled: true }, role }),
    }));
    const builder = await call("builder");
    expect(builder.status).toBe(400);
    expect(((await builder.json()) as { result: { error: string } }).result.error).toContain("not one of your tools");
    expect((await call("voice")).status).toBe(200);
    expect((await call("admin")).status).toBe(200);
  });

  it("logs each tool's name, outcome, box count and duration, so dispatch time can be measured from real runs", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const call = (name: string, args: unknown) => POST(
        new Request("http://127.0.0.1:3000/api/tools/execute", {
          method: "POST",
          headers: { host: "127.0.0.1:3000", "content-type": "application/json", "x-synapse-tool-token": getToolExecToken() },
          body: JSON.stringify({ sessionKey: "test-exec-log", name, arguments: args }),
        }),
      );
      await call("set_screen_sharing", { enabled: false });
      await call("put_elements", { elements: "not a list" });
      await call("put_elements", { elements: [{ id: "note", kind: "text", content: "Hello" }] });
      const lines = info.mock.calls.filter(([tag]) => tag === "[ToolExecute] done").map(([, detail]) => detail as Record<string, unknown>);
      expect(lines).toHaveLength(3);
      expect(lines[0]).toMatchObject({ tool: "set_screen_sharing", ok: true });
      expect(lines[0]).not.toHaveProperty("boxes");
      expect(typeof lines[0]!.durationMs).toBe("number");
      expect(lines[0]!.durationMs as number).toBeGreaterThanOrEqual(0);
      expect(lines[1]).toMatchObject({ tool: "put_elements", ok: false });
      // A refused call sends nothing to the screen, so it has no dispatch time.
      expect(lines[1]).not.toHaveProperty("dispatchMs");
      expect(lines[2]).toMatchObject({ tool: "put_elements", ok: true, boxes: 1 });
      // Dispatch is when the board change went out, before put_elements waits for the browser's measurement.
      expect(typeof lines[2]!.dispatchMs).toBe("number");
      expect(lines[2]!.dispatchMs as number).toBeLessThanOrEqual(lines[2]!.durationMs as number);
    } finally {
      info.mockRestore();
    }
  });

  it("refuses a session key that is not a plain name, before touching any session", async () => {
    for (const sessionKey of ["../../etc", "-flag", "x".repeat(101), 42]) {
      const res = await POST(
        new Request("http://127.0.0.1:3000/api/tools/execute", {
          method: "POST",
          headers: { host: "127.0.0.1:3000", "x-synapse-tool-token": getToolExecToken() },
          body: JSON.stringify({ sessionKey, name: "set_screen_sharing", arguments: { enabled: true } }),
        }),
      );
      expect(res.status, String(sessionKey)).toBe(400);
    }
  });
});
