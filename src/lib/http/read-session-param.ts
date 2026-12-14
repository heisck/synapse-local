/** The workspace session a request names in `?session=`, or a 400 response when it is missing or over 200 characters. */
export function readSessionParam(request: Request): string | Response {
  const session = new URL(request.url).searchParams.get("session") ?? "";
  if (!session || session.length > 200) return Response.json({ error: "session is required." }, { status: 400 });
  return session;
}
