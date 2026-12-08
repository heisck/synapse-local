/**
 * A plain sentence for a microphone that wouldn't start. The browser's own messages ("Not supported",
 * "Permission denied") say what failed but not what to do, so the common ones are turned into a next step.
 */
const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: "The microphone is blocked. Allow it for this page (the icon in the address bar), then reopen voice mode.",
  SecurityError: "The microphone is blocked. Allow it for this page (the icon in the address bar), then reopen voice mode.",
  NotFoundError: "No microphone was found. Plug one in or pick one in your system settings, then reopen voice mode.",
  NotReadableError: "The microphone is busy or unavailable. Close other apps using it, then reopen voice mode.",
  AbortError: "The microphone is busy or unavailable. Close other apps using it, then reopen voice mode.",
  NotSupportedError: "This browser can't record from a microphone here. Try Chrome, Edge or Firefox on this computer.",
  OverconstrainedError: "The microphone doesn't support the needed settings. Pick another one in your system settings.",
};

const FALLBACK = "Microphone or voice detection failed to start. Check mic permissions and try again.";

export function describeMicError(error: unknown): string {
  const name = error instanceof Error || (typeof DOMException !== "undefined" && error instanceof DOMException) ? (error as Error).name : "";
  if (MIC_ERRORS[name]) return MIC_ERRORS[name];
  return error instanceof Error && error.message ? error.message : FALLBACK;
}
