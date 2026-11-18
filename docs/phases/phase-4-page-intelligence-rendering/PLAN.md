# Phase 4 — Page intelligence in the live workstation

## Decisions

Use the active document's local OCR cache for a paginated, extractive index. Opening the index must never start background OCR. Use the browser's measured CSS pixel rectangles, scroll boundaries, page dimensions and normalized OCR boxes for spatial feedback. A command is only verified once the browser has rendered it. Send compact geometry on demand. Keep document content inside the existing local workspace tool boundary.

## Chunks

1. **Document index and retrieval.** Extend the page cache, workspace tools and provider adapters. Test empty, partial, stale and paginated indexes and page dimensions. Done when the model can navigate from the index to a specific page.
2. **Live scene and controls.** Connect SlideViewer, VoiceStage, VoiceMode and workspace tools. Measure browser clipping, viewport and panels before and after fit, fill, scroll, focus and layout changes. Verify a real document in the browser with screenshots and compare all available models against the measured results.
3. **Presentation and continuity.** Render tables, equations, code and incremental steps in the voice workspace. Retain local workstation history, model, page and layout, with accessible navigation and return to live.
4. **Response and voice latency.** Measure provider first text and audio separately. Compare Pocket and Kokoro on identical cold and warm inputs and tune the measured bottlenecks. Preserve cancellation, intelligibility and the unchunked option.
5. **Verification.** Run all unit, integration, type, lint, browser, real provider and speech gates. Record per-model results, measurements, omissions and phase review before marking complete.
6. **Workstation-first screen.** Workstations live only in the left rail (Synapse's curved rail, opened from the logo; hidden during voice until the logo is pressed). Each row has a three-dot menu: pin, clear history, forget model context, remove. The page shows the current workstation's name, a big mascot and Voice mode; "New workstation" shrinks the mascot and asks for a name and a file path. Model and voice pickers sit in a curved right panel (Synapse's slide controls), toggled by the panel icon in the top-right corner beside the helper status and refresh. Each workstation keeps its provider/model (server, saved only after a user pick) and layout (browser). Light, dark and system themes as icons in the rail. Space is hold-to-talk unless a button was reached with Tab. `npm run dev` starts the app and the uv voice helper together and stops both. Done when a browser run shows all of this in both themes.
