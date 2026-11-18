import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A server module that imports a "use client" file gets client-reference stubs instead of real values,
// so constants like MASCOT_CORNERS turn into non-iterables at runtime. Vitest does not apply that
// transform, so this walks the import graph instead.
const SRC = path.resolve(__dirname, "../../../src");

function findRoutes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return findRoutes(full);
    return entry.name === "route.ts" ? [full] : [];
  });
}

function resolveImport(fromFile: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(fromFile), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (existsSync(candidate) && candidate.match(/\.tsx?$/)) return candidate;
  }
  return null;
}

function clientModulesReachedFrom(entry: string): string[] {
  const seen = new Set<string>();
  const found: string[] = [];
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    if (/^\s*["']use client["']/.test(source)) found.push(path.relative(SRC, file));
    // Type-only imports are erased, so they cannot pull a client module in.
    for (const match of source.matchAll(/^\s*(?:import|export)\s+(?!type\s)[^;]*?from\s+["']([^"']+)["']/gm)) {
      const next = resolveImport(file, match[1]);
      if (next) stack.push(next);
    }
  }
  return found;
}

describe("API routes", () => {
  const routes = findRoutes(path.join(SRC, "app/api"));

  it("finds the API routes to check", () => {
    expect(routes.length).toBeGreaterThan(0);
  });

  it.each(routes.map((route) => [path.relative(SRC, route), route]))(
    "%s imports no \"use client\" module, so shared constants stay real values on the server",
    (_name, route) => {
      expect(clientModulesReachedFrom(route)).toEqual([]);
    },
  );
});
