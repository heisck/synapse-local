/**
 * The open page checks in here once a minute (POST). A copy started from the app menu without a window
 * of its own has no other stop control, so its launcher asks how long ago that was (GET) and stops
 * once no page has been open for a while.
 */
let lastSeenAt: number | null = null;

export function POST() {
  lastSeenAt = Date.now();
  return new Response(null, { status: 204 });
}

/** `idleMs` is null until a page has checked in. */
export function GET() {
  return Response.json({ idleMs: lastSeenAt === null ? null : Date.now() - lastSeenAt });
}
