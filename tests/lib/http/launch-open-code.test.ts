import { describe, expect, it } from "vitest";
import { acceptLaunchOpenCode, makeLaunchOpenCode, OPEN_CODE_LIFETIME_MS } from "@/lib/http/launch-open-code.mjs";

const NOW = 1_800_000_000_000;

describe("launch open codes", () => {
  it("accepts a fresh code made with the token, once", () => {
    const spent = new Map<string, number>();
    const code = makeLaunchOpenCode("secret-token", { now: NOW });
    expect(code).not.toContain("secret-token");
    expect(acceptLaunchOpenCode(code, "secret-token", { spent, now: NOW + 1000 })).toBe(true);
    expect(acceptLaunchOpenCode(code, "secret-token", { spent, now: NOW + 2000 })).toBe(false);
  });

  it("refuses a code made with another token, an expired code and an edited expiry", () => {
    const spent = new Map<string, number>();
    expect(acceptLaunchOpenCode(makeLaunchOpenCode("other-token", { now: NOW }), "secret-token", { spent, now: NOW })).toBe(false);
    const code = makeLaunchOpenCode("secret-token", { now: NOW });
    expect(acceptLaunchOpenCode(code, "secret-token", { spent, now: NOW + OPEN_CODE_LIFETIME_MS })).toBe(false);
    const [, nonce, mac] = code.split(".");
    expect(acceptLaunchOpenCode(`${NOW + 10 * OPEN_CODE_LIFETIME_MS}.${nonce}.${mac}`, "secret-token", { spent, now: NOW + OPEN_CODE_LIFETIME_MS })).toBe(false);
  });

  it("refuses malformed codes, including the bare token", () => {
    const spent = new Map<string, number>();
    for (const code of ["", "secret-token", "1.2", "x.y.z", "1.2.3.4", `${NOW}..abc`]) {
      expect(acceptLaunchOpenCode(code, "secret-token", { spent, now: NOW })).toBe(false);
    }
  });

  it("lets a printed link live as long as asked, and forgets spent codes once they expire", () => {
    const spent = new Map<string, number>();
    const code = makeLaunchOpenCode("secret-token", { now: NOW, lifetimeMs: 60 * 60_000 });
    expect(acceptLaunchOpenCode(code, "secret-token", { spent, now: NOW + 30 * 60_000 })).toBe(true);
    expect(spent.size).toBe(1);
    expect(acceptLaunchOpenCode(makeLaunchOpenCode("secret-token", { now: NOW + 2 * 60 * 60_000 }), "secret-token", { spent, now: NOW + 2 * 60 * 60_000 })).toBe(true);
    expect(spent.size).toBe(1);
  });
});
