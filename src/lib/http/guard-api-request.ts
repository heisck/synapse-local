import { timingSafeEqual } from "node:crypto";
import { findCrossSiteRequestProblem } from "./find-cross-site-request-problem";

/**
 * The check in front of every API route (phase 10 decisions 5 and 6), run by `src/proxy.ts` and by the upload route,
 * which the proxy skips because it buffers bodies.
 * 1. Only this app's own page may call: other websites, DNS rebinding and other machines are refused.
 * 2. When the launcher set `SYNAPSE_LAUNCH_TOKEN`, the caller must also hold the launch cookie, which the launcher's
 *    window got from a one-time `/?launch=<code>` (`launch-open-code.mjs`). The token itself reaches only the app
 *    process and the launcher's running file, which only this user can read.
 */

/** One cookie per port: cookies are shared by every port of a host, and two installs may run at once. */
export function launchCookieName(host: string | null): string {
  return `synapse_launch_${host?.match(/:(\d+)$/)?.[1] ?? "80"}`;
}

export function sameToken(supplied: string | null | undefined, expected: string): boolean {
  if (!supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readCookie(request: Request, name: string): string | null {
  for (const part of request.headers.get("cookie")?.split(";") ?? []) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return null;
}

/** A 403 for a request that is not from this app's launched page, logged; null when it may go on. */
export function guardApiRequest(request: Request): Response | null {
  const problem = findCrossSiteRequestProblem(request);
  const token = process.env.SYNAPSE_LAUNCH_TOKEN;
  const missingCookie = !problem && token && !sameToken(readCookie(request, launchCookieName(request.headers.get("host"))), token);
  if (!problem && !missingCookie) return null;
  console.warn("[ApiGuard] refused request", {
    path: new URL(request.url).pathname,
    method: request.method,
    problem: problem ?? "missing or wrong launch cookie",
  });
  const error = problem
    ? "This endpoint only accepts requests from the Synapse Local page."
    : "This tab has no launch key. Open Synapse Local from its app menu entry or run synapse-local.";
  return Response.json({ error }, { status: 403 });
}
