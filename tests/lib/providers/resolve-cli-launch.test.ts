import { describe, expect, it } from "vitest";
import { resolveCliLaunch } from "@/lib/providers/resolve-cli-launch";

/** npm's cmd-shim output for a global `claude` install, as written on Windows. */
const CLAUDE_SHIM = `@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0

IF EXIST "%dp0%\\node.exe" (
  SET "_prog=%dp0%\\node.exe"
) ELSE (
  SET "_prog=node"
  SET PATHEXT=%PATHEXT:;.JS;=;%
)

endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*
`;

const NPM_DIR = "C:\\Users\\kofi\\AppData\\Roaming\\npm";
const files: Record<string, string> = {
  [`${NPM_DIR}\\claude.cmd`]: CLAUDE_SHIM,
  [`${NPM_DIR}\\tool.cmd`]: "@echo off\r\ncall other.exe %*\r\n",
  "C:\\Tools\\codex.exe": "",
};
const windows = {
  platform: "win32" as const,
  env: { PATH: `C:\\Tools;${NPM_DIR}`, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
  isFile: (file: string) => file in files,
  readText: (file: string) => files[file],
  nodePath: "C:\\Program Files\\nodejs\\node.exe",
};

describe("resolveCliLaunch", () => {
  it("runs the command as it is on Linux and macOS", () => {
    expect(resolveCliLaunch("claude", ["--version"], { platform: "linux" })).toEqual({ file: "claude", args: ["--version"] });
  });

  it("on Windows runs an npm shim's script with node, with no shell, so prompt text stays plain arguments", () => {
    const prompt = 'say "hi" & del C:\\*';
    expect(resolveCliLaunch("claude", ["--print", prompt], windows)).toEqual({
      file: windows.nodePath,
      args: [`${NPM_DIR}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`, "--print", prompt],
    });
  });

  it("on Windows finds an .exe on PATH, and takes a full path as given", () => {
    expect(resolveCliLaunch("codex", ["--version"], windows)).toEqual({ file: "C:\\Tools\\codex.exe", args: ["--version"] });
    expect(resolveCliLaunch(`${NPM_DIR}\\claude.cmd`, [], windows).args[0]).toMatch(/claude-code\\cli\.js$/);
  });

  it("leaves a missing command to spawn, which reports it as not installed", () => {
    expect(resolveCliLaunch("gemini", ["--version"], windows)).toEqual({ file: "gemini", args: ["--version"] });
  });

  it("refuses a batch file that is not an npm shim instead of running it through a shell", () => {
    expect(() => resolveCliLaunch("tool", [], windows)).toThrow(/not an npm shim/);
  });
});
