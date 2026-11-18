import { DocHelperCancelledError, getSharedDocHelperClient, type DocHelperClient } from "../documents/doc-helper-client";
import type { PageAnalysis } from "../documents/document-types";
import { getSharedPageCache, type PageCache } from "../documents/page-cache";
import type { WorkstationRecord } from "./workstation-store";

export class WorkstationInactiveError extends Error {
  constructor(workstationId: string) {
    super(`Workstation "${workstationId}" is not active.`);
    this.name = "WorkstationInactiveError";
  }
}

interface InFlightJob {
  workstationId: string;
  fingerprint: string;
  page: number;
  neuralLabel: boolean;
  waiters: number;
  abortController: AbortController;
  promise: Promise<PageAnalysis>;
}

/**
 * Coordinates strictly single-page, active-workstation-only OCR and labelling.
 * Never touches inactive/uploaded documents and never background-scans unused slides.
 * Jumping pages or switching workstations cancels outdated work immediately.
 */
export class PageScheduler {
  private readonly docHelper: Pick<DocHelperClient, "processPage">;
  private readonly cache: PageCache;
  private activeWorkstationId: string | null = null;
  private inFlight: InFlightJob | null = null;

  constructor(
    docHelper: Pick<DocHelperClient, "processPage"> = getSharedDocHelperClient(),
    cache: PageCache = getSharedPageCache(),
  ) {
    this.docHelper = docHelper;
    this.cache = cache;
  }

  /** Cancels any pending/in-flight OCR if the user switched away from the previous workstation. */
  syncActiveWorkstation(activeId: string | null): void {
    if (this.activeWorkstationId !== activeId) {
      this.activeWorkstationId = activeId;
      if (this.inFlight && this.inFlight.workstationId !== activeId) {
        this.cancelCurrent("workstation switched");
      }
    }
  }

  cancelCurrent(reason = "superseded"): void {
    if (!this.inFlight) return;
    console.info("[PageScheduler] cancelling outdated page work", {
      workstationId: this.inFlight.workstationId,
      page: this.inFlight.page,
      reason,
    });
    this.inFlight.abortController.abort();
    this.inFlight = null;
  }

  async requestPage(
    workstation: WorkstationRecord,
    page: number,
    options: { neuralLabel?: boolean; signal?: AbortSignal } = {},
  ): Promise<PageAnalysis> {
    if (!workstation.active || (this.activeWorkstationId !== null && this.activeWorkstationId !== workstation.id)) {
      throw new WorkstationInactiveError(workstation.id);
    }
    if (options.signal?.aborted) {
      throw new DocHelperCancelledError();
    }
    this.activeWorkstationId ??= workstation.id;

    const clamped = Math.max(1, Math.min(workstation.pageCount, Math.trunc(page)));
    const neuralLabel = Boolean(options.neuralLabel);

    // Coalesce concurrent requests (including during disk cache lookup) for the exact same active page.
    let job =
      this.inFlight &&
      this.inFlight.workstationId === workstation.id &&
      this.inFlight.fingerprint === workstation.fingerprint &&
      this.inFlight.page === clamped &&
      (!neuralLabel || this.inFlight.neuralLabel)
        ? this.inFlight
        : null;

    if (!job) {
      if (this.inFlight) {
        this.cancelCurrent(`jumped to page ${clamped}`);
      }

      const abortController = new AbortController();
      const newJob: InFlightJob = {
        workstationId: workstation.id,
        fingerprint: workstation.fingerprint,
        page: clamped,
        neuralLabel,
        waiters: 0,
        abortController,
        promise: Promise.resolve() as unknown as Promise<PageAnalysis>,
      };

      newJob.promise = (async () => {
        try {
          const cached = await this.cache.get(workstation.fingerprint, clamped, { requireNeural: neuralLabel });
          if (abortController.signal.aborted || this.activeWorkstationId !== workstation.id) {
            throw new DocHelperCancelledError();
          }
          if (cached) {
            return cached;
          }

          const analysis = await this.docHelper.processPage(workstation.filePath, clamped, {
            neuralLabel,
            signal: abortController.signal,
          });
          if (!abortController.signal.aborted && this.activeWorkstationId === workstation.id) {
            await this.cache.set(workstation.fingerprint, clamped, analysis, neuralLabel);
          }
          return analysis;
        } catch (err) {
          if (err instanceof DocHelperCancelledError || abortController.signal.aborted) {
            throw new DocHelperCancelledError();
          }
          throw err;
        } finally {
          if (this.inFlight === newJob) {
            this.inFlight = null;
          }
        }
      })();

      this.inFlight = newJob;
      job = newJob;
    }

    job.waiters++;
    const sig = options.signal;
    if (!sig) {
      try {
        return await job.promise;
      } finally {
        job.waiters = Math.max(0, job.waiters - 1);
      }
    }

    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        job.promise,
        new Promise<never>((_, reject) => {
          onAbort = () => {
            job.waiters = Math.max(0, job.waiters - 1);
            if (job.waiters === 0) {
              job.abortController.abort();
            }
            reject(new DocHelperCancelledError());
          };
          sig.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
    } finally {
      if (onAbort) sig.removeEventListener("abort", onAbort);
      if (!sig.aborted) job.waiters = Math.max(0, job.waiters - 1);
    }
  }
}

const GLOBAL_SCHEDULER_KEY = "__synapseLocalPageScheduler__";

export function getSharedPageScheduler(): PageScheduler {
  const g = globalThis as Record<string, unknown>;
  let scheduler = g[GLOBAL_SCHEDULER_KEY] as PageScheduler | undefined;
  if (!scheduler) {
    scheduler = new PageScheduler();
    g[GLOBAL_SCHEDULER_KEY] = scheduler;
  }
  return scheduler;
}
