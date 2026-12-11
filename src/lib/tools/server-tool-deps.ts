import { getSharedPageCache } from "@/lib/documents/page-cache";
import { getSharedDocHelperClient } from "@/lib/documents/doc-helper-client";
import { getSharedPageScheduler } from "@/lib/workstations/page-scheduler";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";
import { getSharedWorkspaceSessionStore } from "./workspace-session-store";
import type { ToolExecutionDeps, ToolRole } from "./workspace-tools";
import { checkYouTubeVideo } from "@/lib/widgets/check-youtube-video";
import { correctCommonsImageFolder } from "@/lib/widgets/correct-commons-image-folder";
import { fetchThumbnailDataUrl, findCommonsImages } from "@/lib/widgets/find-commons-images";
import { findCommonsVideos } from "@/lib/widgets/find-commons-videos";

/**
 * Builds shared ToolExecutionDeps wired to server singletons, propagating optional request AbortSignal. `role` is who
 * calls (phase 8 decision 11): it limits the tools and sends each screen command over that caller's own stream.
 */
export function createServerToolExecutionDeps(sessionKey: string, signal?: AbortSignal, role?: ToolRole): ToolExecutionDeps {
  const wsStore = getSharedWorkstationStore();
  const scheduler = getSharedPageScheduler();
  const sessionStore = getSharedWorkspaceSessionStore();
  const docHelper = getSharedDocHelperClient();

  return {
    role,
    inspectScene: (targetId) => sessionStore.inspectScene(sessionKey, targetId, role),
    waitForVoice: () => sessionStore.waitForVoice(sessionKey, signal),
    readPageIndex: (ws, start) => getSharedPageCache().readIndex(ws.fingerprint, ws.pageCount, start),
    getActiveWorkstation: async () => {
      const ws = await wsStore.getActive();
      const expectedId = sessionStore.getState(sessionKey).workstationId;
      return !expectedId || ws?.id === expectedId ? ws : null;
    },
    setWorkstationPage: (id, page) => wsStore.setPage(id, page),
    processPage: (ws, page) => scheduler.requestPage(ws, page, { signal }),
    readCachedPage: (ws, page) => getSharedPageCache().get(ws.fingerprint, page),
    renderPageDataUrl: async (ws, page) => {
      const rendered = await docHelper.renderPage(ws.filePath, page, { maxSide: 960, signal });
      return `data:${rendered.mimeType};base64,${rendered.imageBase64}`;
    },
    getUiState: () => sessionStore.getState(sessionKey),
    applyCommand: (command) => sessionStore.applyCommand(sessionKey, command, role),
    planParts: (parts) => sessionStore.planParts(sessionKey, parts),
    plannedParts: () => sessionStore.plannedParts(sessionKey),
    unshownParts: () => sessionStore.unshownParts(sessionKey),
    markPartShown: (id) => sessionStore.markPartShown(sessionKey, id),
    markPartsBuilt: (ids) => sessionStore.markPartsBuilt(sessionKey, ids),
    waitForPartBuilt: (id, timeoutMs) => sessionStore.waitForPartBuilt(sessionKey, id, timeoutMs, signal),
    recordCue: (boxId) => sessionStore.recordCue(sessionKey, boxId),
    charsSpokenSinceScreenChange: () => sessionStore.charsSpokenSinceScreenChange(sessionKey),
    claimUnspokenChangeAnswer: () => sessionStore.claimUnspokenChangeAnswer(sessionKey),
    countPartInReply: () => sessionStore.countPartInReply(sessionKey),
    endReply: () => sessionStore.endReply(sessionKey),
    hasReplyEnded: () => sessionStore.hasReplyEnded(sessionKey),
    widgetCommands: (boxId) => sessionStore.widgetCommandsFor(sessionKey, boxId),
    checkYouTube: (id) => checkYouTubeVideo(id),
    correctImageUrl: correctCommonsImageFolder,
    findImages: (query) => findCommonsImages(query),
    findVideos: (query) => findCommonsVideos(query),
    fetchThumbnail: (url) => fetchThumbnailDataUrl(url),
  };
}
