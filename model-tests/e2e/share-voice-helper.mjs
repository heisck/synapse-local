// Lets a test app on another port (an isolated eval copy on :3001) use the one local voice helper, which answers only
// the main app's origin. Only this browser page is affected: its helper requests are sent from Node with the main
// origin, and the answers are handed back with CORS for the page's own origin. Audio arrives whole, not streamed.
const HELPER = "http://127.0.0.1:18230";
// HELPER_ORIGIN: the origin the running helper accepts, when it was started for another app than the one on :3000.
// A helper refuses an origin before reading the body (403); an allowed one gets 415 for this empty text body.
async function helperAccepts(origin) {
  const response = await fetch(`${HELPER}/v1/audio/speech`, { method: "POST", headers: { origin, "content-type": "text/plain" }, body: "" });
  return response.status !== 403;
}

/**
 * When the helper accepts the page's own origin (the eval app started its own helper), nothing is relayed, so audio
 * streams as it does for a learner. A forgotten HELPER_ORIGIN once sent :3000 to a helper started for :3919 and the
 * whole phase 7 eval ran with no voice; now the origin is checked before the run and a wrong one stops it.
 */
export async function shareVoiceHelper(page, pageOrigin, helperOrigin = process.env.HELPER_ORIGIN ?? "http://127.0.0.1:3000") {
  if (pageOrigin && await helperAccepts(pageOrigin)) {
    console.info(`[ShareVoiceHelper] the helper accepts ${pageOrigin}: audio streams directly, nothing relayed`);
    return;
  }
  if (!await helperAccepts(helperOrigin)) {
    throw new Error(`[ShareVoiceHelper] the voice helper on ${HELPER} accepts neither ${pageOrigin} nor ${helperOrigin}: set HELPER_ORIGIN to the origin it was started for`);
  }
  console.info(`[ShareVoiceHelper] relaying the page's helper requests as ${helperOrigin}: audio arrives whole, not streamed`);
  await page.route(`${HELPER}/**`, async (route) => {
    const request = route.request();
    const pageOrigin = request.headers().origin ?? "*";
    const cors = { "access-control-allow-origin": pageOrigin, "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const headers = { ...request.headers(), origin: helperOrigin };
    delete headers.host;
    const response = await fetch(request.url(), { method: request.method(), headers, body: request.postDataBuffer() ?? undefined });
    // The helper refuses origins it was not started for; say which origin to pass instead of a bare 403 in the page.
    if (response.status === 403) console.error(`[ShareVoiceHelper] helper refused origin ${helperOrigin}: set HELPER_ORIGIN to the origin it was started for`);
    const passed = Object.fromEntries([...response.headers].filter(([name]) => !/^(access-control-|content-encoding|content-length|transfer-encoding)/i.test(name)));
    await route.fulfill({ status: response.status, headers: { ...passed, ...cors }, body: Buffer.from(await response.arrayBuffer()) });
  });
}
