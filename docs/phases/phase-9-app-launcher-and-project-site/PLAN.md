# phase-9-app-launcher-and-project-site: plan

**Goal:** Synapse Local behaves like an installed app, and people can find it. After `npm install -g synapse-local`, the first run adds Synapse Local to the app menu on Linux, macOS and Windows for that user. Opening it from the menu starts the server once, opens its own window, and stops the server when that window closes. A project site on GitHub Pages explains the app with real screenshots.

**Why:** the owner asked on 2026-12-12 that the desktop app installs itself on the first run "on all profiles and os types", and that the project reaches people through npm, Google and AI assistants. On 2026-12-13 the owner asked for a licence that stops closed paid platforms, and a site built from pieces of the Synapse landing page.

## Decisions

1. **One menu entry per user, made by the CLI itself** (`scripts/add-synapse-to-app-menu.mjs`). No installer is needed, and each user who runs `synapse-local` gets their own entry. There are no system-wide files and no sudo.
   - Linux: a `.desktop` file in `~/.local/share/applications`.
   - macOS: `~/Applications/Synapse Local.app`, a shell launcher with an icns made by `sips`.
   - Windows: a Start Menu `.lnk`, plus a Desktop `.lnk` added once, made through PowerShell `WScript.Shell`.
2. **The entry runs `node bin/synapse-local.mjs --from-app-menu`.** A menu launch has no terminal PATH, so the first terminal run saves its PATH folders in `~/.config/synapse-local/app-menu.json`. `restoreTerminalPath` puts them back, and then the provider CLIs are found.
   - Output goes to `~/.cache/synapse-local/app.log`.
   - `SYNAPSE_NO_APP_MENU=1` turns the entry off. `synapse-local remove-shortcuts` removes it and records that in the state file, so later launches leave it off until `synapse-local add-shortcuts`.
   - The entry runs the `node` found on PATH when that is the same file as the running one (`stableNodePath`), so a Homebrew upgrade that deletes the old versioned folder does not break it.
   - Only absolute PATH folders are saved, and the latest terminal's folders replace the older ones.
   - `npx` runs never add one, because their folder is temporary.
3. **One server per install.** `~/.cache/synapse-local/running-<hash>.json` holds the pid and port. A second launch opens a window on the running server instead of starting another one. The running copy is recognised by its `application-name` meta tag ("Synapse Local"), not by any page that says "Synapse".
4. **The app window owns the server's life.** The window opens in its own Chromium profile (`app-window` under the cache), so closing it ends the opener process.
   - If the opener ends after `HANDOFF_MS` (3 s), the window was closed and the server stops.
   - If it ends sooner, the window joined a browser that was already open. The server then keeps running until the terminal stops it.
   - Known gap: on macOS, Chrome usually keeps running after its last window closes, so closing the window may not stop the server there. The fix is a page heartbeat with an idle stop; it needs a Mac to verify.
5. **Windows stops the whole process tree** with `taskkill /T /F`, because killing `npm.cmd` alone leaves Next.js running.
6. **Licence: GNU AGPL-3.0-only from 0.1.0-beta.2.** The owner wants to stop closed paid platforms built on Synapse Local, while open-source products stay fine. AGPL is open source (OSI) and makes anyone who runs a changed version as a network service publish its full source. A closed paid product on it is therefore not possible without a separate licence from the author.
   - A strict "no commercial use" licence such as PolyForm Noncommercial would not be open source. It was not chosen.
   - Versions up to 0.1.0-beta.1 stay MIT.
7. **Project site: `website/`, deployed by `.github/workflows/pages.yml`** to https://heisck.github.io/synapse-local/. It is one page:
   - The hero is the Synapse landing's wordmark and glow, in Black Ops One.
   - Scrolling turns the hero into a coil of real app screenshots (`website/coil.js`, a plain-JS port of the Synapse helix). Each feature station opens one screenshot beside a caption with the mascot.
   - Light mode shows light screenshots and dark mode dark ones, through `<picture>` with a `prefers-color-scheme` source.
   - Reduced motion and short landscape screens get a plain list of feature rows.
   - The last station holds open and scrolls away, so no empty screen is left before the install section.
   - Open tiles are resized, not scaled, so screenshots stay sharp.
8. **Reach:**
   - Search data: JSON-LD (`SoftwareApplication` and `FAQPage`), Open Graph tags, a sitemap and an IndexNow key file.
   - A README FAQ written as the questions people search for.
   - npm keywords, GitHub topics and the repo homepage set to the site.
   - Google Search Console and Bing Webmaster Tools need the owner's sign-in.

## Chunks

1. **App menu entry and first-run install** (`scripts/add-synapse-to-app-menu.mjs`, `bin/synapse-local.mjs`, `install.sh`, `install.ps1`, `desktop/icons/`). Tests: `tests/scripts/add-synapse-to-app-menu.test.ts`. Done when the entry is made on Linux and the pure parts (paths, quoting, plist, shortcut env) pass on every OS in CI.
2. **Single instance and window lifecycle** (`scripts/start-synapse-app.mjs`, `scripts/dev-with-voice-helper.mjs`). Tests: `tests/scripts/start-synapse-app.test.ts`, `tests/scripts/dev-with-voice-helper.test.ts`. Done when a second launch reuses the server, closing the window stops it, and Windows tree kill is covered.
3. **Licence switch** (`LICENSE`, `package.json`, README). Done when GitHub and npm show AGPL-3.0.
4. **Project site** (`website/`). Done when `audit.mjs` is clean at 360/390/768/1440, a blind review's fails are fixed, and Pages deploys.
5. **Release 0.1.0-beta.2** and the phase review.
