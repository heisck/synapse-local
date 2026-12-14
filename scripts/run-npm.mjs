import { spawnSync } from "node:child_process";

/**
 * How to start npm. On Windows it is `npm.cmd`, and Node runs a `.cmd` only through a shell (it throws EINVAL
 * otherwise, since the April 2024 security release), so the arguments must be plain words: a shell would split them.
 */
export function npmSpawnSettings(platform = process.platform) {
  return platform === "win32" ? { command: "npm.cmd", shell: true } : { command: "npm", shell: false };
}

/** Runs npm with plain-word arguments (package names, flags) and waits for it. */
export function runNpm(args, options = {}, platform = process.platform) {
  const unsafe = args.find((arg) => !/^[\w@./:=-]+$/.test(arg));
  if (unsafe !== undefined) throw new Error(`npm argument "${unsafe}" is not a plain word.`);
  const { command, shell } = npmSpawnSettings(platform);
  return spawnSync(command, args, { ...options, shell });
}
