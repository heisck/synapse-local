# phase-9-app-launcher-and-project-site: progress

One entry per finished chunk.

## Chunks 1 to 4: app menu entry, window lifecycle, licence, project site (2026-12-13)

- **App menu:** the first terminal run adds a per-user entry on Linux, macOS and Windows. A menu launch restores the saved PATH folders and logs to `~/.cache/synapse-local/app.log`. `remove-shortcuts` and `SYNAPSE_NO_APP_MENU=1` work.
- **Lifecycle:** one server per install (a running file holds the pid and port). The app window has its own profile; closing it stops the server, and an early hand-off to an open browser leaves it running. Windows uses `taskkill /T /F`.
- **Licence:** AGPL-3.0-only (official text, so GitHub detects it). The README explains what it allows and that beta.1 stays MIT.
- **Site:** the coil hero with real light and dark screenshots (1280 px webp, 208 KB for all ten), the mascot on caption rules and above install, and the commands in the hero and the install section.
- **Checked:**
  - Site `audit.mjs` clean at 360/390/768/1440.
  - One blind Sonnet review: its fixes were made (empty end screen, small open tile, faint dark tiles, small captions, ragged right captions, mobile command wrap, control heights).
  - Reduced-motion fallback seen in a screenshot.
- **Traps:**
  - A CSS-scaled tile on a `will-change` layer is drawn blurry and cut by neighbours in 3D. Resize the tile and push it forward instead.
  - Under a subpath, `robots.txt` is not read, so the sitemap has to be submitted by hand.
  - Dark screenshots were taken on an isolated copy of the app (own HOME, port 3123), never the owner's dev server.
