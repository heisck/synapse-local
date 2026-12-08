// Makes one browser page treat the test workstation as the active one, by answering only that page's
// GET /api/workstations itself. The server's active workstation (the owner's, who may be using the same dev server)
// is never switched, so test runs can't change what the owner sees.
export async function treatAsActiveWorkstation(page, workstationId, base) {
  await page.route(/\/api\/workstations(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    // Fetched here, not with route.fetch: the app refuses requests without Origin or Sec-Fetch-Site.
    const body = await (await fetch(`${base}/api/workstations`, { headers: { origin: base } })).json();
    if (!body.workstations?.some((w) => w.id === workstationId)) throw new Error(`No workstation ${workstationId}; create it first.`);
    body.workstations = body.workstations.map((w) => ({ ...w, active: w.id === workstationId }));
    body.activeId = workstationId;
    await route.fulfill({ json: body });
  });
}
