import { NextResponse, type NextRequest } from "next/server";
import { guardApiRequest, launchCookieName } from "@/lib/http/guard-api-request";
import { acceptLaunchOpenCode } from "@/lib/http/launch-open-code.mjs";

/**
 * Runs `guardApiRequest` in front of every API route (phase 10 decision 5), so a new route cannot forget it, and
 * trades the launcher's one-time `/?launch=<code>` for the launch cookie (decision 6).
 * Two routes guard themselves and stay out of the matcher:
 * - `/api/workstations/upload`: a proxy buffers request bodies and cuts them at `proxyClientMaxBodySize`, and an
 *   upload may be 512 MB.
 * - `/api/tools/execute`: the MCP server's loopback route, which checks its own token.
 */

/** Next's default `proxyClientMaxBodySize`: a proxy hands the route only this much of a body, cut without an error. */
export const PROXY_BODY_LIMIT_BYTES = 10 * 1024 * 1024;

/**
 * Codes already traded, so each opens one window. Kept in this module: if Next ever loads the proxy afresh, a code can
 * be traded again until it expires, which its few minutes of life bound.
 */
const spentOpenCodes = new Map<string, number>();

export function proxy(request: NextRequest): NextResponse | Response {
  const { pathname, searchParams } = request.nextUrl;
  if (pathname.startsWith("/api/")) {
    const refused = guardApiRequest(request);
    if (refused) return refused;
    // A body with no length that runs past the limit is cut, and the route's JSON parse then fails with a 400.
    if (Number(request.headers.get("content-length")) > PROXY_BODY_LIMIT_BYTES) {
      console.warn("[ApiGuard] refused an oversized body", { path: pathname, contentLength: request.headers.get("content-length") });
      return Response.json({ error: "The request body is too large." }, { status: 413 });
    }
    return NextResponse.next();
  }

  const token = process.env.SYNAPSE_LAUNCH_TOKEN;
  const supplied = searchParams.get("launch");
  if (!token || supplied === null) return NextResponse.next();
  // Next needs an absolute Location here (a relative one is a 500 under `next start`). It reads 127.0.0.1 as localhost
  // in both this URL and the request's, sees the same host, and sends the browser a relative Location, so the window
  // stays on the address its cookie is for.
  const target = request.nextUrl.clone();
  target.searchParams.delete("launch");
  const response = NextResponse.redirect(target, 307);
  if (acceptLaunchOpenCode(supplied, token, { spent: spentOpenCodes })) {
    response.cookies.set(launchCookieName(request.headers.get("host")), token, { httpOnly: true, sameSite: "strict", path: "/" });
  } else {
    console.warn("[ApiGuard] ignored a wrong, expired or used launch code", { path: pathname });
  }
  return response;
}

export const config = { matcher: ["/", "/api/((?!workstations/upload$|tools/execute$).*)"] };
