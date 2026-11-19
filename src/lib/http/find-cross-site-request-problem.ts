/**
 * Our routes start programs on the user's machine, so only this app's own page may call them.
 * Blocks other websites (Origin / Sec-Fetch-Site), DNS rebinding and other machines on the network (Host).
 */

const THIS_MACHINE_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Returns why the request must be refused, or null when it comes from this app. */
export function findCrossSiteRequestProblem(request: Request): string | null {
  const host = request.headers.get("host");
  if (!host) return "missing Host header";
  if (!THIS_MACHINE_HOSTNAMES.has(host.replace(/:\d+$/, "").toLowerCase())) return `Host "${host}" is not this machine`;

  const origin = request.headers.get("origin");
  if (origin && origin !== `http://${host}`) return `Origin "${origin}" is not this app`;

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return `Sec-Fetch-Site "${fetchSite}"`;

  // Browsers send Sec-Fetch-Site on every request (and Origin on POST/PUT); bare local programs send neither. That
  // includes GET: a model's own web-fetch tool on this machine must not read the user's documents from localhost.
  if (!origin && !fetchSite) return "missing Origin or Sec-Fetch-Site header";

  return null;
}

/** A 403 response for a refused request, logged. Null when the request may go on. */
export function refuseCrossSiteRequest(request: Request, routeName: string): Response | null {
  const problem = findCrossSiteRequestProblem(request);
  if (!problem) return null;
  console.warn(`[${routeName}] refused request not from this app`, { problem });
  return Response.json({ error: "This endpoint only accepts requests from the Synapse Local page." }, { status: 403 });
}
