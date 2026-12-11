#!/usr/bin/env node
/**
 * `npm run dev`: starts the Next.js app and the local voice helper (through uv) together.
 * Ctrl+C, or the app stopping, stops the voice helper too. If the helper stops on its own
 * (for example another copy is already running) the app keeps going.
 */
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const log = (message) => console.log(`[dev] ${message}`);

/**
 * Runs `app` and `helper` ({ name, command, args }) side by side. Each child leads its own process group,
 * so stopping it also stops what it started (uv starts Python). Resolves with the app's exit code.
 */
export function runTogether(app, helper, { stopSignals = ["SIGINT", "SIGTERM", "SIGHUP"] } = {}) {
  const groups = process.platform !== "win32";
  const running = new Set();
  const started = [];
  let stopping = false;
  let interrupted = false;

  const start = ({ name, command, args }) => {
    const child = spawn(command, args, { cwd: repoRoot, stdio: "inherit", detached: groups });
    running.add(child);
    started.push(child);
    child.on("error", (error) => log(`${name} could not start: ${error.message}`));
    // "close" also fires when the program never started, where "exit" does not.
    child.on("close", () => running.delete(child));
    return child;
  };
  // Signals the whole process group, even after its leader has gone, so nothing it started is left behind.
  const kill = (child, signal) => {
    if (!child.pid) return;
    try {
      if (groups) process.kill(-child.pid, signal);
      else if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    } catch (error) {
      if (error.code !== "ESRCH") log(`could not stop process ${child.pid}: ${error.message}`);
    }
  };

  return new Promise((resolve) => {
    const appChild = start(app);
    const helperChild = helper ? start(helper) : null;

    const stopAll = (signal = "SIGTERM") => {
      if (stopping) {
        // Asked again while stopping: stop everything at once.
        started.forEach((child) => kill(child, "SIGKILL"));
        return;
      }
      stopping = true;
      started.forEach((child) => kill(child, signal));
      // Anything still alive after 5 s is stopped for good.
      setTimeout(() => started.forEach((child) => kill(child, "SIGKILL")), 5000).unref();
    };
    for (const signal of stopSignals) {
      process.on(signal, () => {
        interrupted = true;
        stopAll(signal === "SIGHUP" ? "SIGTERM" : signal);
      });
    }

    helperChild?.on("close", (code, signal) => {
      if (!stopping) log(`${helper.name} stopped (${signal ?? `exit ${code}`}); the app keeps running without it.`);
    });
    appChild.on("close", (code, signal) => {
      log(`${app.name} stopped (${signal ?? `exit ${code}`}); stopping the rest.`);
      stopAll();
      // Ctrl+C is a normal way to stop; a crash or a kill is not.
      // A program that never started reports a negative code.
      const exitCode = interrupted ? 0 : typeof code === "number" && code >= 0 ? code : 1;
      const done = () => (running.size === 0 ? resolve(exitCode) : setTimeout(done, 50));
      done();
    });
  });
}

/** First free port from `start` up. Next would quietly move off a busy 3000, leaving the helper allowing only :3000. */
export async function findFreePort(start = 3000) {
  for (let port = start; port < start + 50; port++) {
    const free = await new Promise((resolve) => {
      const probe = net.createServer().once("error", () => resolve(false));
      probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error(`no free port from ${start} to ${start + 49}`);
}

export function hasUv() {
  const found = spawnSync("uv", ["--version"], { stdio: "ignore" });
  return found.status === 0;
}

/**
 * The voice helper, allowed to answer only the app's own address on `port` (or its default :3000 when unset). It
 * listens on `helperPort` when given, else its default 18230.
 */
export function voiceHelperFor(port, helperPort) {
  const origins = port ? ["--origin", `http://127.0.0.1:${port}`, "--origin", `http://localhost:${port}`] : [];
  const listen = helperPort ? ["--port", String(helperPort)] : [];
  return { name: "voice helper", command: "uv", args: ["run", "voice-helper/voice-helper.py", ...origins, ...listen] };
}

/**
 * `SYNAPSE_VOICE_HELPER_PORT`, when set to a valid port: a second checkout runs its own helper there, since the
 * default 18230 belongs to the first one. Throws on a bad value rather than silently using the default.
 */
export function helperPortFromEnv(value) {
  if (value === undefined || value.trim() === "") return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`SYNAPSE_VOICE_HELPER_PORT must be a port number from 1 to 65535 (got "${value}").`);
  return port;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const extraArgs = process.argv.slice(2);
  const hasPort = extraArgs.some((arg) => arg === "--port" || arg === "-p") || process.env.PORT;
  const chosen = hasPort ? [] : ["--port", String(await findFreePort())];
  const nextArgs = ["dev", "--hostname", "127.0.0.1", ...chosen, ...extraArgs];
  // Run Next's own script with this Node, which also works on Windows where .bin/next is a shell wrapper.
  const app = { name: "app", command: process.execPath, args: [path.join(repoRoot, "node_modules", "next", "dist", "bin", "next"), ...nextArgs] };
  let helper = null;
  if (process.env.SYNAPSE_SKIP_VOICE_HELPER) {
    log("SYNAPSE_SKIP_VOICE_HELPER is set; starting the app only.");
  } else if (!hasUv()) {
    log("uv was not found, so speech is off. Install it from https://docs.astral.sh/uv/ and run npm run dev again.");
  } else {
    // The helper only answers this app's own address; a custom --port needs that address too.
    const portAt = nextArgs.findIndex((arg) => arg === "--port" || arg === "-p");
    const helperPort = helperPortFromEnv(process.env.SYNAPSE_VOICE_HELPER_PORT);
    // The page is built with the same port, so it calls this helper (Next inlines NEXT_PUBLIC_ values).
    if (helperPort) {
      process.env.NEXT_PUBLIC_SYNAPSE_VOICE_HELPER_PORT = String(helperPort);
      log(`the voice helper listens on ${helperPort} (SYNAPSE_VOICE_HELPER_PORT).`);
    }
    helper = voiceHelperFor(portAt > 0 ? nextArgs[portAt + 1] : process.env.PORT, helperPort);
    log("starting the app and the voice helper. The first run downloads the speech models, which takes a while.");
  }
  runTogether(app, helper).then((code) => process.exit(code));
}
