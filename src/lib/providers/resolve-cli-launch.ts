import fs from "node:fs";
import path from "node:path";

/** What to start for a CLI command: the file to run and its full argument list. */
interface CliLaunch {
  file: string;
  args: string[];
}

interface ResolveOptions {
  platform?: NodeJS.Platform;
  env?: Readonly<Record<string, string | undefined>>;
  isFile?: (file: string) => boolean;
  readText?: (file: string) => string;
  nodePath?: string;
}

/** npm's cmd-shim ends by running node on the package's script: `"%_prog%"  "%dp0%\node_modules\…\cli.js" %*`. */
const NPM_SHIM_SCRIPT = /"%dp0%\\([^"%]+\.[cm]?js)"\s+%\*/i;

const isFileOnDisk = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
const readTextFile = (file: string) => fs.readFileSync(file, "utf8");

/** The file Windows would run for `command`: as given when it has a folder or an extension, else the first PATH hit. */
function findOnWindowsPath(command: string, env: Readonly<Record<string, string | undefined>>, isFile: (file: string) => boolean): string | null {
  const extensions = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  const named = path.win32.extname(command) ? [command] : extensions.map((extension) => `${command}${extension.toLowerCase()}`);
  const folders = /[\\/]/.test(command) ? [""] : (env.PATH ?? env.Path ?? "").split(";").filter(Boolean);
  for (const folder of folders) {
    for (const name of named) {
      const file = folder ? path.win32.join(folder, name) : name;
      if (isFile(file)) return file;
    }
  }
  return null;
}

/**
 * How to start a provider CLI with no shell, on every platform. Linux and macOS run the command as it is. On Windows an
 * npm-installed CLI is a `.cmd` shim, which Node runs only through cmd.exe, and cmd.exe would read the prompt text in
 * the arguments as commands. So a shim is opened and its script run with node directly, the same thing the shim does.
 * A `.cmd` that is not an npm shim is refused rather than run through a shell.
 */
export function resolveCliLaunch(command: string, args: string[], options: ResolveOptions = {}): CliLaunch {
  const { platform = process.platform, env = process.env, isFile = isFileOnDisk, readText = readTextFile, nodePath = process.execPath } = options;
  if (platform !== "win32") return { file: command, args };
  const found = findOnWindowsPath(command, env, isFile);
  if (!found) return { file: command, args }; // spawn reports ENOENT, which callers already read as "not installed"
  if (!/\.(bat|cmd)$/i.test(found)) return { file: found, args };
  const script = NPM_SHIM_SCRIPT.exec(readText(found))?.[1];
  if (!script) {
    throw new Error(`${found} is a batch file but not an npm shim, so it can't be run without a shell; set the provider command to its .exe or script.`);
  }
  return { file: nodePath, args: [path.win32.join(path.win32.dirname(found), script), ...args] };
}
