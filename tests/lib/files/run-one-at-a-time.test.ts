import { describe, expect, it } from "vitest";
import { createOneAtATimeQueue } from "@/lib/files/run-one-at-a-time";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe("createOneAtATimeQueue", () => {
  it("runs tasks with the same key in order, never two at once", async () => {
    const run = createOneAtATimeQueue();
    const log: string[] = [];
    const gate = deferred();
    const first = run("k", async () => {
      log.push("first start");
      await gate.promise;
      log.push("first end");
      return 1;
    });
    const second = run("k", async () => {
      log.push("second start");
      return 2;
    });
    await Promise.resolve();
    expect(log).toEqual(["first start"]);
    gate.resolve();
    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(log).toEqual(["first start", "first end", "second start"]);
  });

  it("runs tasks with different keys side by side", async () => {
    const run = createOneAtATimeQueue();
    const gate = deferred();
    const blocked = run("a", () => gate.promise.then(() => "a"));
    expect(await run("b", async () => "b")).toBe("b");
    gate.resolve();
    expect(await blocked).toBe("a");
  });

  it("gives a failure to its own caller only and still runs the next task", async () => {
    const run = createOneAtATimeQueue();
    const failed = run("k", async () => {
      throw new Error("first broke");
    });
    const next = run("k", async () => "still ran");
    await expect(failed).rejects.toThrow("first broke");
    expect(await next).toBe("still ran");
  });

  it("starts a key afresh after its queue drains", async () => {
    const run = createOneAtATimeQueue();
    expect(await run("k", async () => 1)).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(await run("k", async () => 2)).toBe(2);
  });
});
