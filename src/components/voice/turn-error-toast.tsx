"use client";

import { AnimatePresence, motion } from "framer-motion";
import { CircleAlert, Clock, X } from "lucide-react";
import type { TurnErrorNotice } from "@/lib/voice/describe-turn-error";

/**
 * A failed turn, as a toast over the top of the screen (owner, 2026-12-12: the usage-limit message sat in the page in
 * red and pushed the board down). It floats, so nothing moves when it comes or goes, and stays until it is closed or
 * the next turn starts. The provider's full message is its tooltip and is in the console.
 */
export function TurnErrorToast({ notice, detail, onClose }: { notice: TurnErrorNotice | null; detail?: string; onClose: () => void }) {
  return (
    <AnimatePresence>
      {notice && (
        <motion.div
          key={notice.text}
          role="alert"
          data-testid="turn-error-toast"
          data-limit={notice.limit || undefined}
          title={detail}
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
          className="fixed left-1/2 top-4 z-[70] flex w-max max-w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 items-start gap-2.5 rounded-xl border border-border bg-popover py-2.5 pl-3 pr-1.5 text-sm text-popover-foreground shadow-lg"
        >
          {notice.limit ? (
            <Clock className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
          ) : (
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden />
          )}
          <p className="min-w-0 break-words">{notice.text}</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Dismiss"
            className="-my-1 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:size-11"
          >
            <X className="size-4" aria-hidden />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
