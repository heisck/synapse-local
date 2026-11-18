import { getSharedDocHelperClient } from "@/lib/documents/doc-helper-client";
import { getSharedPageScheduler } from "@/lib/workstations/page-scheduler";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";
import { getSharedWorkspaceSessionStore } from "./workspace-session-store";
import type { ToolExecutionDeps } from "./workspace-tools";

/** Builds shared ToolExecutionDeps wired to server singletons, propagating optional request AbortSignal. */
export function createServerToolExecutionDeps(sessionKey: string, signal?: AbortSignal): ToolExecutionDeps {
  const wsStore = getSharedWorkstationStore();
  const scheduler = getSharedPageScheduler();
  const sessionStore = getSharedWorkspaceSessionStore();
  const docHelper = getSharedDocHelperClient();

  return {
    getActiveWorkstation: () => wsStore.getActive(),
    setWorkstationPage: (id, page) => wsStore.setPage(id, page),
    processPage: (ws, page) => scheduler.requestPage(ws, page, { signal }),
    renderPageDataUrl: async (ws, page) => {
      const rendered = await docHelper.renderPage(ws.filePath, page, { maxSide: 960, signal });
      return `data:${rendered.mimeType};base64,${rendered.imageBase64}`;
    },
    getUiState: () => sessionStore.getState(sessionKey),
    applyCommand: (command) => sessionStore.applyCommand(sessionKey, command),
  };
}
