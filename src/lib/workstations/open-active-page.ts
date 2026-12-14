import { getSharedWorkstationStore, type WorkstationRecord } from "./workstation-store";

/**
 * The workstation and page a page route asks for, or the error response: 400 for a page that is not a whole number
 * from 1 to the page count, 404 for an unknown workstation, 409 (`inactiveError`) for one that is not active.
 */
export async function openActivePage(
  context: { params: Promise<{ id: string; page: string }> },
  inactiveError: string,
): Promise<{ workstation: WorkstationRecord; page: number } | Response> {
  const { id, page: rawPage } = await context.params;
  const page = Number(rawPage);
  if (!Number.isInteger(page) || page < 1) return Response.json({ error: "Invalid page number." }, { status: 400 });
  const workstation = await getSharedWorkstationStore().getById(id);
  if (!workstation) return Response.json({ error: "Workstation not found." }, { status: 404 });
  if (!workstation.active) return Response.json({ error: inactiveError }, { status: 409 });
  if (page > workstation.pageCount) {
    return Response.json({ error: `Page ${page} exceeds page count (${workstation.pageCount}).` }, { status: 400 });
  }
  return { workstation, page };
}
