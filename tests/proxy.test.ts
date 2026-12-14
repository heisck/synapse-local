import fs from "node:fs";
import path from "node:path";
import { unstable_doesMiddlewareMatch as proxyRunsOn } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { launchCookieName } from "@/lib/http/guard-api-request";
import { makeLaunchOpenCode } from "@/lib/http/launch-open-code.mjs";
import { config, PROXY_BODY_LIMIT_BYTES, proxy } from "@/proxy";

const PAGE = { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "sec-fetch-site": "same-origin" };

/** The route guards itself: a proxy would cut its body at the buffer limit, or it checks its own token. */
const SELF_GUARDED = ["/api/workstations/upload", "/api/tools/execute"];

function call(pathAndQuery: string, headers: Record<string, string> = PAGE, method = "GET"): Response {
  const url = `http://127.0.0.1:3000${pathAndQuery}`;
  if (!proxyRunsOn({ config, url })) throw new Error(`the proxy does not run on ${pathAndQuery}`);
  return proxy(new NextRequest(url, { method, headers }));
}
const passed = (response: Response) => response.headers.get("x-middleware-next") === "1";

/** Every API route on disk, as its URL path with sample values for the dynamic segments. */
function apiRoutePaths(): string[] {
  const root = path.join(process.cwd(), "src", "app");
  return fs
    .readdirSync(path.join(root, "api"), { recursive: true, encoding: "utf8" })
    .filter((file) => path.basename(file) === "route.ts")
    .map((file) => `/api/${path.dirname(file).split(path.sep).join("/")}`.replace(/\[[^\]]+\]/g, "x1"));
}

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.unstubAllEnvs());

describe("proxy: one guard for every API route", () => {
  it("runs on every API route but the two that guard themselves, and on the page that receives the launch token", () => {
    const routes = apiRoutePaths();
    expect(routes.length).toBeGreaterThan(15);
    expect(routes).toEqual(expect.arrayContaining(SELF_GUARDED));
    for (const route of routes) {
      expect(proxyRunsOn({ config, url: `http://127.0.0.1:3000${route}` }), route).toBe(!SELF_GUARDED.includes(route));
    }
    expect(proxyRunsOn({ config, url: "http://127.0.0.1:3000/?launch=x" })).toBe(true);
    expect(proxyRunsOn({ config, url: "http://127.0.0.1:3000/api/workstations/upload-other" })).toBe(true);
  });

  it("refuses a request from another website on every API route it runs on", () => {
    for (const route of apiRoutePaths().filter((route) => !SELF_GUARDED.includes(route))) {
      const response = call(route, { host: "127.0.0.1:3000", origin: "https://evil.example" }, "POST");
      expect(response.status, route).toBe(403);
    }
  });

  it("refuses a bare local program (no Origin or Sec-Fetch-Site), DNS rebinding and other machines", () => {
    expect(call("/api/providers", { host: "127.0.0.1:3000" }).status).toBe(403);
    expect(call("/api/providers", { ...PAGE, host: "evil.example" }).status).toBe(403);
    expect(call("/api/providers", { ...PAGE, host: "192.168.1.5:3000" }).status).toBe(403);
  });

  it("refuses a body the proxy would cut, by its declared length, and lets a normal one through", () => {
    expect(call("/api/workspace/canvas", { ...PAGE, "content-length": String(PROXY_BODY_LIMIT_BYTES + 1) }, "PUT").status).toBe(413);
    expect(passed(call("/api/workspace/canvas", { ...PAGE, "content-length": String(PROXY_BODY_LIMIT_BYTES) }, "PUT"))).toBe(true);
  });

  it("lets this app's own page through when no launch token is set (dev server)", () => {
    expect(passed(call("/api/providers"))).toBe(true);
    expect(passed(call("/?launch=anything"))).toBe(true);
  });
});

describe("proxy: launch token (phase 10 decision 6)", () => {
  beforeEach(() => vi.stubEnv("SYNAPSE_LAUNCH_TOKEN", "secret-token"));

  it("refuses this app's page without the launch cookie, with a message that says how to open it", async () => {
    const response = call("/api/providers/command", PAGE, "PUT");
    expect(response.status).toBe(403);
    expect((await response.json()).error).toMatch(/launch key/);
  });

  it("refuses a wrong cookie and a cookie made for another port", () => {
    expect(call("/api/providers", { ...PAGE, cookie: `${launchCookieName(PAGE.host)}=wrong` }).status).toBe(403);
    expect(call("/api/providers", { ...PAGE, cookie: "synapse_launch_4000=secret-token" }).status).toBe(403);
  });

  it("lets the page through with the right cookie", () => {
    expect(passed(call("/api/providers", { ...PAGE, cookie: "synapse_launch_3000=secret-token" }))).toBe(true);
  });

  it("trades a one-time launch code for an HttpOnly SameSite=Strict cookie and drops it from the address", () => {
    const code = makeLaunchOpenCode("secret-token");
    const response = call(`/?launch=${code}&x=1`, { host: "127.0.0.1:3000" });
    expect(response.status).toBe(307);
    // Absolute, as Next requires of a proxy redirect; Next makes it relative before it reaches the browser.
    const location = new URL(response.headers.get("location") ?? "");
    expect(`${location.pathname}${location.search}`).toBe("/?x=1");
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("synapse_launch_3000=secret-token");
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=strict/i);
    // Someone who read the code off the browser's command line afterwards gets nothing.
    expect(call(`/?launch=${code}`, { host: "127.0.0.1:3000" }).headers.get("set-cookie")).toBeNull();
  });

  it("gives no cookie for a guess or for the bare token, but still drops it from the address", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const supplied of ["guess", "secret-token"]) {
      const response = call(`/?launch=${supplied}`, { host: "127.0.0.1:3000" });
      expect(response.status).toBe(307);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
  });

  it("serves the page itself untouched when no token is offered", () => {
    expect(passed(call("/", { host: "127.0.0.1:3000" }))).toBe(true);
  });
});
