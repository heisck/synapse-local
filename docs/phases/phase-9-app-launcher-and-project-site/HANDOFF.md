# phase-9 handoff

**Current:** chunk 5, release 0.1.0-beta.2 and the phase review.

**Next step:**
1. Run the gates, then commit and push.
2. Watch CI on all three OSes and the Pages deploy.
3. Bump to 0.1.0-beta.2 and publish with `--tag beta`; the owner approves 2FA.
4. The phase review is done and its findings are fixed. Next chunk: on macOS, a page heartbeat so that closing the window stops the server (PLAN decision 4).

**Blockers:** Google Search Console and Bing Webmaster Tools need the owner's sign-in.

**Not tested on a real machine:** the macOS `.app` and the Windows `.lnk` launches. On Linux and in unit tests, CI covers only the pure parts.
