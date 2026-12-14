#!/usr/bin/env node
// Finds what makes the docs lie: a link or a `src/...` path to a file that is gone, a `#heading` that no longer exists,
// and a code name in backticks (`buildWidgetDocument`, `WIDGET_CSP`) that no code file holds any more.
// Ported from the Synapse repo's check-doc-links.mjs and stale-doc-symbols.mjs, as one script.
//
//   node scripts/check-docs.mjs          # list problems, exit 1 if there are any
//
// A doc that names code on purpose that this repo does not hold (a plan not built yet, an outside library's API) says
// so beside the text: `<!-- not-code: startFastTurn; chunk 15, not built yet -->`. Those names are exempt in that doc.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// docs/build-guide quotes outside APIs, not this repo's code. A PROGRESS.md is a dated log: it names files and code as
// they were when the chunk finished, and the PLAN beside it holds what is true now. docs/history holds finished phases,
// kept as written, so neither is checked.
const OUTSIDE_API_DOCS = /^docs\/build-guide\//;
const DATED_RECORDS = /(^|\/)PROGRESS\.md$|^docs\/history\//;
const NOT_CODE_FILE = /\.(md|png|jpe?g|gif|webp|svg|ico|pdf|woff2?|ttf|mp3|mp4|wav|onnx|bin|gz|zip|lock|jsonl)$/i;

/** True for names that look like code: camelCase, PascalCase with two humps, SCREAMING_SNAKE. */
export function looksLikeCodeName(name) {
  if (name.length < 5) return false;
  return /^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(name) || /^[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*$/.test(name)
    || /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/.test(name);
}

/** The lines of a markdown document outside fenced code blocks, with 1-based line numbers. */
function proseLines(markdown) {
  const out = [];
  let fence = null;
  markdown.split(/\r?\n/).forEach((line, index) => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) { if (!fence) fence = marker[1][0]; else if (fence === marker[1][0]) fence = null; return; }
    if (!fence) out.push({ line, number: index + 1 });
  });
  return out;
}

/** Code names in a document's inline code: `obj.method()` and `<Card>` count by their last name. */
export function codeNameMentions(markdown) {
  const out = [];
  for (const { line, number } of proseLines(markdown)) {
    for (const match of line.matchAll(/`([^`\n]+)`/g)) {
      const span = match[1].trim().replace(/^<\/?|\/?>$/g, "").replace(/\(\)$/, "");
      if (!/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(span)) continue;
      const name = span.split(".").pop();
      if (looksLikeCodeName(name)) out.push({ name, line: number });
    }
  }
  return out;
}

/** Names a document declares are not this repo's code, from `<!-- not-code: a b; reason -->`. */
export function notCodeNames(markdown) {
  const names = new Set();
  for (const match of markdown.matchAll(/<!--\s*not-code:\s*([^;>]*?)\s*(?:;[^>]*)?-->/g)) {
    for (const name of match[1].split(/[\s,]+/)) if (name) names.add(name);
  }
  return names;
}

/** GitHub-style heading anchors of a markdown document. */
export function headingAnchors(markdown) {
  const ids = new Set();
  const counts = new Map();
  for (const { line } of proseLines(markdown)) {
    const match = line.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (!match) continue;
    const slug = match[1].replace(/<[^>]*>/g, "").replace(/[`*_~]/g, "").toLowerCase()
      .replace(/[^\p{L}\p{N}_\-\s]/gu, "").trim().replace(/\s/g, "-");
    const count = counts.get(slug) ?? 0;
    ids.add(count ? `${slug}-${count}` : slug);
    counts.set(slug, count + 1);
  }
  return ids;
}

/** Links and backticked repo paths in a document, as { target, line, isCodePath }. */
export function linkMentions(markdown) {
  const out = [];
  for (const { line, number } of proseLines(markdown)) {
    for (const match of line.matchAll(/!?\[[^\]]*\]\((<[^>]+>|[^\s)]+)(?:\s+["'][^)]*["'])?\)/g)) {
      out.push({ target: match[1].replace(/^<|>$/g, ""), line: number, isCodePath: false });
    }
    const withoutLinks = line.replace(/!?\[[^\]]*\]\([^)]*\)/g, "");
    for (const match of withoutLinks.matchAll(/`((?:docs|src|tests|model-tests|replay-tests|scripts)\/[^`\s]+)`/g)) {
      out.push({ target: match[1], line: number, isCodePath: true });
    }
  }
  return out;
}

/**
 * Problems in the given docs, `{ path: markdown }` with repo-relative paths. `fileExists` and `readFile` take paths
 * relative to the repo root; `codeNames` is every identifier in the code files.
 */
export function findDocProblems(docs, { codeNames, fileExists, readFile }) {
  const problems = [];
  for (const [path, markdown] of Object.entries(docs)) {
    if (DATED_RECORDS.test(path)) continue;
    for (const { target, line, isCodePath } of linkMentions(markdown)) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(target)) continue; // a URL or an absolute path
      if (isCodePath && /[*{}<>…]|\.\.\./.test(target)) continue; // a pattern, not a file
      let decoded = target;
      try { decoded = decodeURIComponent(target); } catch { /* keep it as written */ }
      if (isCodePath) decoded = decoded.replace(/:~?\d+(?:[-,]\d+)*\+?$/, ""); // `src/x.ts:12`
      const [file, anchor] = decoded.split("#", 2);
      const destination = file ? posix.join(isCodePath ? "" : posix.dirname(path), file.split("?")[0]).replace(/\/$/, "") : path;
      if (!fileExists(destination)) problems.push({ path, line, problem: `links to ${target}, which does not exist` });
      else if (anchor && destination.endsWith(".md") && !headingAnchors(readFile(destination)).has(anchor.toLowerCase())) {
        problems.push({ path, line, problem: `links to ${target}, but that heading does not exist` });
      }
    }
    if (OUTSIDE_API_DOCS.test(path)) continue;
    const exempt = notCodeNames(markdown);
    for (const { name, line } of codeNameMentions(markdown)) {
      if (!codeNames.has(name) && !exempt.has(name)) problems.push({ path, line, problem: `names \`${name}\`, which no code file holds` });
    }
  }
  return problems;
}

function scanRepo(root) {
  // Tracked plus new files git does not ignore, so a name in an uncommitted file still counts.
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0").filter((file) => file && existsSync(join(root, file)));
  const docs = Object.fromEntries(files.filter((file) => file.endsWith(".md") && !file.startsWith("node_modules/"))
    .map((file) => [file, readFileSync(join(root, file), "utf8")]));
  const codeNames = new Set();
  for (const file of files) {
    if (NOT_CODE_FILE.test(file) || file.startsWith("replay-tests/corpus/")) continue;
    for (const match of readFileSync(join(root, file), "utf8").matchAll(/[A-Za-z_$][\w$]*/g)) codeNames.add(match[0]);
  }
  const fileExists = (path) => existsSync(join(root, path)) && (statSync(join(root, path)).isFile() || statSync(join(root, path)).isDirectory());
  const readFile = (path) => readFileSync(join(root, path), "utf8");
  return { problems: findDocProblems(docs, { codeNames, fileExists, readFile }), docCount: Object.keys(docs).length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const started = Date.now();
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const { problems, docCount } = scanRepo(root);
  for (const { path, line, problem } of problems) console.log(`${path}:${line} ${problem}`);
  console.log(`[CheckDocs] ${problems.length} problem(s) in ${docCount} docs, ${Date.now() - started} ms`);
  if (problems.length) process.exitCode = 1;
}
