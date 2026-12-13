# phase-9 handoff

**Current:** chunk 5 is done. 0.1.0-beta.2 is on npm under the `beta` tag; CI passed on Linux, macOS and Windows.

**Next step:**
1. The owner points `latest` at beta.2: `npm dist-tag add synapse-local@0.1.0-beta.2 latest` (needs their 2FA; the browser link expires in about 5 minutes).
2. Next chunk: on macOS, a page heartbeat so that closing the window stops the server (PLAN decision 4).

**Blockers:** Google Search Console and Bing Webmaster Tools need the owner's sign-in. A web search on 2026-12-13 found none of the repo, npm page or site yet.

**Not tested on a real machine:** the macOS `.app` and the Windows `.lnk` launches. On Linux and in unit tests, CI covers only the pure parts.

**Trap:** npm 12 blocks install scripts by default, so `postinstall` does not run on `npm i -g`. That is harmless because the first build copies the VAD files itself (`scripts/start-synapse-app.mjs`).
