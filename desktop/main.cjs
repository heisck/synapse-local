const { app, BrowserWindow, session, shell } = require("electron");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

const isPackaged = app.isPackaged;
const appRoot = isPackaged ? path.join(process.resourcesPath, "app-bundle") : path.resolve(__dirname, "..");

let mainWindow = null;
const children = [];

function findFreePort(start = 3000) {
  return new Promise((resolve, reject) => {
    let port = start;
    const tryPort = () => {
      if (port >= start + 50) return reject(new Error("No free localhost port found."));
      const server = net.createServer();
      server.once("error", () => {
        port += 1;
        tryPort();
      });
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(port)));
    };
    tryPort();
  });
}

function findUv() {
  const probe = spawnSync("uv", ["--version"], { stdio: "ignore" });
  if (probe.status === 0) return "uv";
  const home = app.getPath("home");
  const exe = process.platform === "win32" ? "uv.exe" : "uv";
  for (const cand of [
    path.join(home, ".local", "bin", exe),
    path.join(home, ".cargo", "bin", exe),
    "/opt/homebrew/bin/uv",
  ]) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

function spawnTracked(command, args, env = process.env) {
  const groups = process.platform !== "win32";
  const child = spawn(command, args, {
    cwd: appRoot,
    env,
    stdio: "pipe",
    detached: groups,
  });
  children.push(child);
  child.stderr?.on("data", (buf) => console.error(`[SynapseDesktop] ${buf.toString().trim()}`));
  return child;
}

function stopChildren() {
  const groups = process.platform !== "win32";
  for (const child of children) {
    if (!child.pid) continue;
    try {
      if (groups) process.kill(-child.pid, "SIGTERM");
      else child.kill("SIGTERM");
    } catch {
      // Already exited.
    }
  }
}

async function waitUntilReady(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // Server still booting.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

const SPLASH_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Synapse Local</title>
  <style>
    body { margin: 0; height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0d1117; color: #e6edf3; }
    .dot { width: 12px; height: 12px; border-radius: 999px; background: #10b981; animation: pulse 1.2s infinite ease-in-out; }
    @keyframes pulse { 0%, 100% { transform: scale(0.8); opacity: 0.45; } 50% { transform: scale(1.25); opacity: 1; } }
    p { margin-top: 14px; font-size: 14px; opacity: 0.8; }
  </style>
</head>
<body>
  <div class="dot"></div>
  <p>Starting Synapse Local…</p>
</body>
</html>`;

async function boot() {
  const port = await findFreePort(3000);
  const url = `http://127.0.0.1:${port}`;
  const allowedOrigin = url;

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const currentUrl = webContents.getURL();
    if (permission === "media" && currentUrl.startsWith(allowedOrigin)) {
      return callback(true);
    }
    callback(false);
  });

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    title: "Synapse Local",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target) && !target.startsWith(allowedOrigin)) {
      void shell.openExternal(target);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  await mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(SPLASH_HTML)}`);

  // Run Next.js using Electron's embedded Node runtime (no external Node needed inside desktop binaries!).
  const nextBin = path.join(appRoot, "node_modules", "next", "dist", "bin", "next");
  spawnTracked(process.execPath, [nextBin, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: "production",
  });

  const uv = findUv();
  if (uv) {
    spawnTracked(uv, [
      "run",
      path.join(appRoot, "voice-helper", "voice-helper.py"),
      "--origin",
      `http://127.0.0.1:${port}`,
      "--origin",
      `http://localhost:${port}`,
    ]);
  }

  const ready = await waitUntilReady(url);
  if (ready && mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadURL(url);
  }
}

app.whenReady().then(boot);

app.on("window-all-closed", () => {
  stopChildren();
  app.quit();
});

app.on("before-quit", () => {
  stopChildren();
});
