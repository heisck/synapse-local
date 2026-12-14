// The learner's spoken turns per workstation, kept in this browser. Plain storage helpers with no rendering, so the
// home page can clear a history without loading the rich text, code and maths renderers.

export interface LocalTurn { userText: string; assistantText: string }

/** Where a workstation's spoken turns are kept in this browser. */
export const historyKeyFor = (workstationId: string | null | undefined) => `synapse-local:history:${workstationId ?? "voice"}`;

/** Deletes a workstation's local history. Its model context and layout are separate and stay. */
export const HISTORY_CLEARED_EVENT = "synapse-local:history-cleared";

export function clearLocalTurns(key: string): boolean {
  try {
    localStorage.removeItem(key);
    // An open voice screen showing this history empties at once.
    window.dispatchEvent(new CustomEvent(HISTORY_CLEARED_EVENT, { detail: key }));
    return true;
  } catch (error) {
    console.error("[LocalTurnHistory] could not clear history", error);
    return false;
  }
}

export function readLocalTurns(key: string): LocalTurn[] {
  try {
    const items = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(items) ? items.filter(t => t && typeof t.userText === "string" && typeof t.assistantText === "string") : [];
  } catch (error) {
    console.warn("[LocalTurnHistory] could not read history", error);
    return [];
  }
}
