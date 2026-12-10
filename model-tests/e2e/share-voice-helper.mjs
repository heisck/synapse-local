// Lets a test app on another port (an isolated eval copy on :3001) use the one local voice helper, which answers only
// the main app's origin. Only this browser page is affected: its helper requests are sent from Node with the main
// origin, and the answers are handed back with CORS for the page's own origin. Audio arrives whole, not streamed.
const HELPER = "http://127.0.0.1:18230";
// HELPER_ORIGIN: the origin the running helper accepts, when it was started for another app than the one on :3000.
export async function shareVoiceHelper(page, helperOrigin = process.env.HELPER_ORIGIN ?? "http://127.0.0.1:3000") {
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
