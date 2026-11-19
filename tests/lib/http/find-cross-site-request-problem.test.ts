import { beforeEach, describe, expect, it, vi } from "vitest";

const { findCrossSiteRequestProblem, refuseCrossSiteRequest } = await import("@/lib/http/find-cross-site-request-problem");

function requestWith(headers: Record<string, string>): Request {
  return new Request("http://localhost:3000/api/x", { headers });
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("findCrossSiteRequestProblem", () => {
  it.each([
    ["a same-origin page request from localhost:3000 with no Origin header", { host: "localhost:3000", "sec-fetch-site": "same-origin" }],
    ["a same-origin request from 127.0.0.1 that sends its Origin and Sec-Fetch-Site", {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "sec-fetch-site": "same-origin",
    }],
    ["a request from the IPv6 loopback [::1]", { host: "[::1]:3000", "sec-fetch-site": "same-origin" }],
    ["a request typed into the address bar (Sec-Fetch-Site none)", { host: "localhost:3000", "sec-fetch-site": "none" }],
  ])("allows %s", (_label, headers) => {
    expect(findCrossSiteRequestProblem(requestWith(headers))).toBeNull();
  });

  it("refuses a request with no Host header", () => {
    expect(findCrossSiteRequestProblem(new Request("http://localhost:3000/api/x"))).toBe("missing Host header");
  });

  it("refuses a request whose Host is another machine on the network", () => {
    expect(findCrossSiteRequestProblem(requestWith({ host: "192.168.1.5:3000" }))).toBe('Host "192.168.1.5:3000" is not this machine');
  });

  it("refuses a DNS-rebinding request whose Host is a public name", () => {
    expect(findCrossSiteRequestProblem(requestWith({ host: "evil.com" }))).toBe('Host "evil.com" is not this machine');
  });

  it("refuses a request whose Origin is another website", () => {
    const problem = findCrossSiteRequestProblem(requestWith({ host: "localhost:3000", origin: "https://evil.com" }));
    expect(problem).toBe('Origin "https://evil.com" is not this app');
  });

  it("refuses a request from this machine but another port, since that is another app", () => {
    const problem = findCrossSiteRequestProblem(requestWith({ host: "localhost:3000", origin: "http://localhost:4000" }));
    expect(problem).toBe('Origin "http://localhost:4000" is not this app');
  });

  it("refuses a request that Sec-Fetch-Site marks cross-site", () => {
    expect(findCrossSiteRequestProblem(requestWith({ host: "localhost:3000", "sec-fetch-site": "cross-site" }))).toBe(
      'Sec-Fetch-Site "cross-site"',
    );
  });

  it("refuses a request that Sec-Fetch-Site marks same-site (another subdomain of the same site)", () => {
    expect(findCrossSiteRequestProblem(requestWith({ host: "localhost:3000", "sec-fetch-site": "same-site" }))).toBe(
      'Sec-Fetch-Site "same-site"',
    );
  });

  it("refuses a POST or PUT request with no Origin or Sec-Fetch-Site header", () => {
    const post = new Request("http://localhost:3000/api/x", { method: "POST", headers: { host: "localhost:3000" } });
    const put = new Request("http://localhost:3000/api/x", { method: "PUT", headers: { host: "localhost:3000" } });

    expect(findCrossSiteRequestProblem(post)).toBe("missing Origin or Sec-Fetch-Site header");
    expect(findCrossSiteRequestProblem(put)).toBe("missing Origin or Sec-Fetch-Site header");
  });

  it("refuses a bare GET from a local program (a model's web-fetch tool) but allows the page's own GET", () => {
    const bare = new Request("http://127.0.0.1:3000/api/workstations", { headers: { host: "127.0.0.1:3000" } });
    expect(findCrossSiteRequestProblem(bare)).toBe("missing Origin or Sec-Fetch-Site header");
    const page = new Request("http://127.0.0.1:3000/api/workstations", { headers: { host: "127.0.0.1:3000", "sec-fetch-site": "same-origin" } });
    expect(findCrossSiteRequestProblem(page)).toBeNull();
    const typed = new Request("http://127.0.0.1:3000/", { headers: { host: "127.0.0.1:3000", "sec-fetch-site": "none" } });
    expect(findCrossSiteRequestProblem(typed)).toBeNull();
  });

  it("allows a POST request from this app's page with matching Origin", () => {
    const post = new Request("http://localhost:3000/api/x", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000" },
    });
    expect(findCrossSiteRequestProblem(post)).toBeNull();
  });
});

describe("refuseCrossSiteRequest", () => {
  it("returns null so the route continues when the request is from this app", () => {
    expect(refuseCrossSiteRequest(requestWith({ host: "localhost:3000", "sec-fetch-site": "same-origin" }), "TestRoute")).toBeNull();
  });

  it("returns a 403 JSON error and logs a warning when the request is refused", async () => {
    const response = refuseCrossSiteRequest(requestWith({ host: "localhost:3000", origin: "https://evil.com" }), "TestRoute");

    expect(response?.status).toBe(403);
    expect(response?.headers.get("content-type")).toContain("application/json");
    expect(await response?.json()).toEqual({ error: "This endpoint only accepts requests from the Synapse Local page." });
    expect(console.warn).toHaveBeenCalledWith("[TestRoute] refused request not from this app", {
      problem: 'Origin "https://evil.com" is not this app',
    });
  });
});
