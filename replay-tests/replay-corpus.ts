import fs from "node:fs";
import path from "node:path";
import { WIDGET_THEME_VARS } from "@/lib/widgets/build-widget-document";

/**
 * Every saved box in a corpus folder (replay-tests/corpus, spec-corpus or scene-corpus), sorted by file name. A missing or
 * empty folder throws: a replay that silently ran nothing would pass while checking nothing.
 */
export function readCorpus<Entry>(folder: string): Array<{ name: string; entry: Entry }> {
  const dir = path.resolve(__dirname, folder);
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort() : [];
  if (!names.length) throw new Error(`[Replay] no saved boxes in ${dir}; fill it with scripts/harvest-replay-boxes.mjs`);
  return names.map((name) => ({ name, entry: JSON.parse(fs.readFileSync(path.join(dir, name), "utf-8")) as Entry }));
}

/** The app's dark-theme colours, as the board hands them to a widget. */
export function darkTheme(): Record<string, string> {
  const css = fs.readFileSync(path.resolve(__dirname, "../src/app/globals.css"), "utf-8");
  const block = css.match(/\n\.dark \{([\s\S]*?)\n\}/)?.[1] ?? "";
  const vars = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
  return Object.fromEntries(WIDGET_THEME_VARS.filter((name) => vars[name]).map((name) => [name, vars[name]]));
}
