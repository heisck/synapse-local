import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const installScript = fs.readFileSync(path.resolve(__dirname, "../install.sh"), "utf8");

describe("install.sh", () => {
  // /dev/tty passes `-r` and `-w` with no controlling terminal, and `</dev/tty` then fails and, under `set -e`, stops
  // the install (phase 10 review). setsid runs the check the way Docker, CI or `ssh` without -t would.
  it.skipIf(process.platform !== "linux")("runs setup without the terminal when there is none, instead of stopping", () => {
    const check = installScript.match(/^if (.+); then\n\s+node scripts\/setup-synapse\.mjs "\$@" <\/dev\/tty$/m)?.[1];
    expect(check).toBeDefined();
    const answer = execFileSync("setsid", ["-w", "bash", "-c", `set -euo pipefail; if ${check}; then echo terminal; else echo none; fi`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(answer.trim()).toBe("none");
  });
});
