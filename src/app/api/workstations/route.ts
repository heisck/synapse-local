import { InvalidDocumentPathError } from "@/lib/documents/validate-local-path";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

export async function GET() {
  const store = getSharedWorkstationStore();
  const workstations = await store.list();
  const active = workstations.find((w) => w.active) ?? null;
  return Response.json({ workstations, activeId: active?.id ?? null });
}

export async function POST(request: Request) {

  const body = (await request.json().catch(() => null)) as {
    filePath?: unknown;
    name?: unknown;
    activate?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Body must be a JSON object." }, { status: 400 });
  }

  try {
    const store = getSharedWorkstationStore();
    const workstation = await store.add({
      filePath: body.filePath,
      name: typeof body.name === "string" ? body.name : undefined,
      activate: typeof body.activate === "boolean" ? body.activate : true,
    });
    return Response.json({ workstation }, { status: 201 });
  } catch (err) {
    if (err instanceof InvalidDocumentPathError) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    console.error("[WorkstationsRoute] failed to add workstation", err);
    return Response.json({ error: err instanceof Error ? err.message : "Failed to open local file." }, { status: 500 });
  }
}
