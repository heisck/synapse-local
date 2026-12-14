import { describe, expect, it } from "vitest";
import { readSessionParam } from "@/lib/http/read-session-param";

const request = (query: string) => new Request(`http://127.0.0.1:3000/api/workspace/canvas${query}`);

describe("readSessionParam", () => {
  it("returns the session named in the query", () => {
    expect(readSessionParam(request("?session=voice-1"))).toBe("voice-1");
  });

  it.each([["missing", ""], ["empty", "?session="], ["over 200 characters", `?session=${"s".repeat(201)}`]])(
    "answers 400 when the session is %s",
    async (_case, query) => {
      const result = readSessionParam(request(query));
      expect(result).toBeInstanceOf(Response);
      expect((result as Response).status).toBe(400);
      expect(await (result as Response).json()).toEqual({ error: "session is required." });
    },
  );

  it("accepts a session of exactly 200 characters", () => {
    expect(readSessionParam(request(`?session=${"s".repeat(200)}`))).toBe("s".repeat(200));
  });
});
