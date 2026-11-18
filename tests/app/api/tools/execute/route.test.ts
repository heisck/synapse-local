import { describe, expect, it } from "vitest";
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
});
