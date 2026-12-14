# How Synapse Local fits together

Synapse Local is a Next.js app that runs on the learner's own machine. The learner's own AI CLI (Claude Code, Codex, Gemini CLI or Antigravity) does the thinking; the app owns the files, the screen and the voice. Nothing goes to a Synapse server, because there is none.

One running example below: a learner opens a slide deck and says "explain slide 12".

## The parts

| Part | Where | What it does |
| --- | --- | --- |
| Launcher | `bin/synapse-local.mjs`, `scripts/start-synapse-app.mjs` | Builds the app when the source is newer than the build, starts it on the first free port from 3000 with the voice helper beside it, and opens an app window |
| App | `src/app/`, `src/components/` | The voice screen, Plan mode and the board, served by Next.js |
| API guard | `src/proxy.ts`, `src/lib/http/guard-api-request.ts` | Checks every `/api` request before its route runs |
| Provider runner | `src/lib/providers/` | Starts the learner's CLI, keeps it warm between turns, and turns its output into one reply stream |
| Workspace tools | `src/lib/tools/` | The tools a model uses to draw on the board, open pages and ask quizzes, and the teaching prompt |
| Board | `src/lib/workspace/`, `src/lib/widgets/`, `src/components/workspace/` | Places boxes on a grid, fits them to the screen and runs model-made widgets in a sandboxed frame |
| Voice helper | `voice-helper/voice-helper.py` | Local speech: Pocket TTS and Kokoro-82M speak, Parakeet hears. HTTP on `127.0.0.1:18230` |
| Document helper | `doc-helper/doc_helper.py`, `src/lib/documents/doc-helper-client.ts` | Renders PDF pages, reads `.pptx` text, runs OCR and layout labelling. A worker process the server talks to over stdin |
| Stores | `src/lib/workstations/`, `src/lib/plan/plan-store.ts` | Workstations, page cache, Plan trails and progress, as files in the learner's data and cache folders |
| Setup and update | `scripts/setup-synapse.mjs`, `scripts/update-synapse.mjs`, `scripts/add-synapse-to-app-menu.mjs` | First-run setup (uv, OCR models, a provider CLI if the learner agrees), updates and the app menu entry |
| Project site | `website/` | The static site on GitHub Pages |

The Python helpers run through [uv](https://docs.astral.sh/uv/), which setup installs, so the learner never manages a Python environment.

## One turn, in order

1. **Opening the deck.** The learner picks a PDF. The server copies it into the documents folder and asks the document helper for page 12: an image, the text and the labelled layout. The page cache keeps the result, so a second look costs nothing.
2. **Speaking.** The browser listens with Silero VAD. When the learner stops, the audio goes to the voice helper, which turns it into text.
3. **Asking the model.** The browser posts the text to `/api/conversation/stream`. The guard checks the request first. The route builds the teaching prompt and sends the turn to the learner's CLI. A CLI that is already running for this conversation takes it straight away; otherwise a new one starts.
4. **Tools.** The model calls workspace tools such as showing page 12 or drawing a diagram. Claude Code, Antigravity and Gemini CLI reach them through `src/lib/tools/mcp-workspace-server.mjs`, a small MCP server the CLI starts. That server calls `/api/tools/execute` on loopback with a per-run token. Codex gets them as dynamic tools in its app-server protocol.
5. **Talking while drawing.** Text and tool results stream back to the browser as server-sent events. The browser cuts the text into sentences, the voice helper speaks each one, and the board draws boxes in step with the words.
6. **Checking the board.** The model can look at what it drew (box sizes, overflow, a text description) and fix it in the same turn.

Plan mode uses the same pieces. It first asks the model for a course map of the deck, then builds each level (lesson, practice, quiz) when the learner opens it, and saves it so a replay needs no AI call.

## Security boundary

The app listens on `127.0.0.1` only, but other programs and web pages on the same machine can still reach that port. So every `/api` route sits behind one guard:

- **Same site only.** A request from another site, or a cross-site browser fetch, is refused.
- **Launch key.** Each start makes a random token, `SYNAPSE_LAUNCH_TOKEN`, which lives in the app's environment and in a running file only this user can read, so a second launch can open its window. The launcher never puts the token itself in a URL: it opens `/?launch=<code>`, where the code is signed with the token, works once, and expires after 3 minutes. The proxy trades a good code for an HttpOnly, SameSite=Strict cookie, and an API request without that cookie is refused. The CLI that runs a model turn does not inherit the token, so commands the model runs cannot use it. `npm run dev` sets no token, so in a dev checkout only the same-site check applies.
- **Two routes guard themselves.** Uploads (up to 512 MB, more than the proxy passes through) and the MCP tool route (its own token).
- **Files.** A local path from the browser must be absolute and name a real file of a supported type, at most 512 MB, before it is read. An upload is saved under a cleaned name in the documents folder.
- **Widgets.** Model-made HTML runs in a sandboxed frame with a strict content security policy.
- **Provider CLIs.** The app runs the learner's unmodified CLI, signed in by the learner. It never reads, copies or forwards their login files or tokens (see [AGENTS.md](../AGENTS.md#8-provider-clis-stay-inside-their-terms)).

How to report a problem: [SECURITY.md](../SECURITY.md).

## Where data lives

| What | Default folder | Override |
| --- | --- | --- |
| Workstation list | `~/.config/synapse-local/workstations.json` | `SYNAPSE_WORKSTATIONS_PATH` |
| Uploaded documents | `~/.local/share/synapse-local/documents` | `SYNAPSE_DOCUMENTS_DIR` |
| Plan trails and progress | `~/.local/share/synapse-local/plans` | `SYNAPSE_PLANS_DIR` |
| Rendered page cache | `~/.cache/synapse-local/pages` | `SYNAPSE_CACHE_DIR` |
| OCR models (about 39 MB) | `~/.cache/synapse-local/ocr-models` | `SYNAPSE_OCR_MODELS_DIR` |

`XDG_DATA_HOME` and `XDG_CACHE_HOME` move the documents and OCR model folders when set. The other stores always use the paths above, unless overridden.

## Environment variables

None are needed for normal use.

| Variable | Used by | What it does |
| --- | --- | --- |
| `SYNAPSE_NO_UPDATE_CHECK=1` | Launcher | Skips the background check for a new version |
| `SYNAPSE_NO_APP_MENU=1` | Launcher | Does not add the app menu entry on first run |
| `SYNAPSE_INSTALL_DIR` | `install.sh`, `install.ps1` | Where the one-line installer puts Synapse (default `~/.synapse-local`) |
| `SYNAPSE_STT_MODEL` | Voice helper | Speech recognition model (default `nemo-parakeet-tdt-0.6b-v2`) |
| `SYNAPSE_MODELS_BASE_URL` | Setup | Where the OCR models are downloaded from |
| `SYNAPSE_VOICE_HELPER_PORT` | `npm run dev` | Runs this checkout's voice helper on another port, so two checkouts can run at once |
| `SYNAPSE_SKIP_VOICE_HELPER=1` | `npm run dev` | Starts only the app, without the voice helper |
| `SYNAPSE_TEST_PDFS_DIR` | `npm run test:python` | A folder of real PDFs for the slow document helper tests |
| Store paths | Server | See [Where data lives](#where-data-lives) |

## Tests

Each layer and what it catches: [TESTING.md](TESTING.md). Phases and what is left: [BUILD.md](BUILD.md).
