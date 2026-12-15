import { pickCourseMapModel } from "../conversation/pick-course-map-model";
import type { ProviderId } from "../providers/detect-installed-provider-clis";
import type { WorkstationRecord } from "../workstations/workstation-store";
import { extractDocumentPages, type ExtractedSlidePage } from "./extract-document-pages";
import { getSharedPlanStore, type PlanStore } from "./plan-store";
import type { CoursePlanMap, PlanSection, PlanSkippedPage, PlanTrailNode } from "./plan-types";
import { isRecord } from "../is-record";
import { runPlanModelJson } from "./run-plan-model-json";

const PLAN_WINDOW_SIZE = 20;

interface RawWindowUnit {
  sectionTitle?: string;
  sectionSummary?: string;
  continuePreviousSection?: boolean;
  title?: string;
  goal?: string;
  kind?: string;
  pages?: number[];
  concepts?: string[];
  estimatedMinutes?: number;
}

interface RawWindowResponse {
  courseTitle?: string;
  units?: RawWindowUnit[];
  skipped?: Array<{ page?: number; reason?: string }>;
}

interface RawPatchResponse {
  placements?: Array<{
    page?: number;
    action?: "skip" | "attach" | "new";
    reason?: string;
    targetUnitIndex?: number;
    title?: string;
    goal?: string;
    concepts?: string[];
  }>;
}

const WINDOW_SYSTEM_PROMPT = [
  "You are an expert curriculum planner building a progressive, zero-skip learning trail from slide text.",
  "Follow the slides in their exact chronological order without skipping any examinable content.",
  "Group contiguous slides into short 3-5 minute teaching units (1 to 4 slides each, one core concept or closely related group per unit).",
  "Choose kind='illustration' when a slide block is primarily a worked example, calculation walkthrough, code trace, or step-by-step diagram; otherwise kind='lesson'.",
  "Only mark a slide in `skipped` if it has zero examinable content (cover/title slide, agenda, 'thank you', blank, or pure admin/copyright).",
  "Every page number in the supplied window MUST appear in either one unit's `pages` array or `skipped`. Never invent page numbers outside the window.",
  "Return ONLY valid JSON matching the requested schema. No markdown fences or commentary.",
].join("\n");

const PATCH_SYSTEM_PROMPT = [
  "You are repairing missing pages in a sequential course map so zero examinable slides are skipped.",
  "For each missing page, either mark it `skip` (only if title/admin/blank), `attach` to an existing unit index, or create a `new` short teaching unit.",
  "Return ONLY valid JSON. No markdown fences or commentary.",
].join("\n");

/** Computes which pages in `expectedPages` are missing from `units` and `skipped`. */
export function findMissingWindowPages(
  expectedPages: number[],
  units: Array<{ pages: number[] }>,
  skipped: PlanSkippedPage[],
): number[] {
  const covered = new Set<number>();
  for (const unit of units) {
    for (const p of unit.pages) covered.add(p);
  }
  for (const s of skipped) covered.add(s.page);
  return expectedPages.filter((p) => !covered.has(p));
}

function buildWindowPrompt(
  deckTitle: string,
  pages: ExtractedSlidePage[],
  previousContext: { sectionTitle: string; lastUnitTitle: string; lastPage: number } | null,
): string {
  const start = pages[0].page;
  const end = pages[pages.length - 1].page;
  const slidesBlock = pages
    .map((p) => {
      const body = (p.text || "(no extracted text — visual/blank slide)").slice(0, 1_400);
      return `<slide page="${p.page}" diagram="${p.hasDiagram ? "yes" : "no"}">\nTitle: ${p.title}\n${body}\n</slide>`;
    })
    .join("\n\n");

  const handoff = previousContext
    ? `Previous window ended in section "${previousContext.sectionTitle}" with unit "${previousContext.lastUnitTitle}" (page ${previousContext.lastPage}). Set "continuePreviousSection": true on your first unit if it continues that same section.`
    : "This is the start of the deck.";

  return [
    `Deck: "${deckTitle}" (window: pages ${start}-${end}).`,
    handoff,
    "",
    "Group pages strictly in order into short 3-5 minute units (1-4 pages each). Group related consecutive units under clear sectionTitle values (3-6 units per section).",
    "Return JSON in this exact shape:",
    `{"courseTitle":"string","units":[{"sectionTitle":"string","sectionSummary":"string","continuePreviousSection":false,"title":"string","goal":"After this you can ...","kind":"lesson|illustration","pages":[1,2],"concepts":["concept 1","concept 2"],"estimatedMinutes":4}],"skipped":[{"page":1,"reason":"Cover slide"}]}`,
    "",
    "<slides>",
    slidesBlock,
    "</slides>",
  ].join("\n");
}

function buildPatchPrompt(
  missingPages: ExtractedSlidePage[],
  existingUnits: Array<{ index: number; title: string; pages: number[] }>,
): string {
  const unitsSummary = existingUnits
    .map((u) => `Unit ${u.index}: "${u.title}" (pages ${u.pages.join(", ")})`)
    .join("\n");
  const missingBlock = missingPages
    .map((p) => `<slide page="${p.page}" diagram="${p.hasDiagram ? "yes" : "no"}">\nTitle: ${p.title}\n${(p.text || "(no text)").slice(0, 900)}\n</slide>`)
    .join("\n\n");

  return [
    "These pages were left out of the window map. Place EVERY ONE of them:",
    "",
    "Existing units:",
    unitsSummary || "(none)",
    "",
    "Missing pages:",
    missingBlock,
    "",
    'Return JSON: {"placements":[{"page":5,"action":"attach|new|skip","targetUnitIndex":0,"title":"string","goal":"string","concepts":["c1"],"reason":"string"}]}',
  ].join("\n");
}

interface NormalizedUnit {
  sectionTitle: string;
  sectionSummary: string;
  continuePreviousSection: boolean;
  title: string;
  goal: string;
  kind: "lesson" | "illustration";
  pages: number[];
  concepts: string[];
  estimatedMinutes: number;
}

/** Model text as a trimmed string of at most `max` characters; "" for anything that is not a string. */
function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Up to `max` concept names from the model, each a non-empty string of at most 80 characters. */
function cleanConcepts(value: unknown, max: number): string[] {
  return (Array.isArray(value) ? value : []).map((concept) => cleanText(concept, 80)).filter(Boolean).slice(0, max);
}

function sanitizeWindowResponse(
  raw: RawWindowResponse | null,
  expectedPages: number[],
  pageByNumber: Map<number, ExtractedSlidePage>,
): { courseTitle?: string; units: NormalizedUnit[]; skipped: PlanSkippedPage[] } {
  const allowed = new Set(expectedPages);
  const used = new Set<number>();
  const units: NormalizedUnit[] = [];

  for (const item of Array.isArray(raw?.units) ? raw.units : []) {
    if (!isRecord(item)) continue;
    const pages = (Array.isArray(item.pages) ? item.pages : [])
      .map((p) => Number(p))
      .filter((p) => Number.isInteger(p) && allowed.has(p) && !used.has(p))
      .sort((a, b) => a - b);
    if (!pages.length) continue;
    pages.forEach((p) => used.add(p));

    const firstPage = pageByNumber.get(pages[0]);
    const title = (cleanText(item.title, 100) || firstPage?.title || `Pages ${pages[0]}–${pages[pages.length - 1]}`).slice(0, 100);
    const kind: "lesson" | "illustration" = item.kind === "illustration" ? "illustration" : "lesson";
    const concepts = cleanConcepts(item.concepts, 6);

    units.push({
      sectionTitle: cleanText(item.sectionTitle, 90) || "Core Foundations",
      sectionSummary: cleanText(item.sectionSummary, 220),
      continuePreviousSection: Boolean(item.continuePreviousSection),
      title,
      goal: cleanText(item.goal, 180) || `Understand ${title}`.slice(0, 180),
      kind,
      pages,
      concepts: concepts.length ? concepts : [title],
      estimatedMinutes: Math.max(2, Math.min(6, Math.round(Number(item.estimatedMinutes) || 4))),
    });
  }

  const skipped: PlanSkippedPage[] = [];
  for (const item of Array.isArray(raw?.skipped) ? raw.skipped : []) {
    if (!isRecord(item)) continue;
    const p = Number(item.page);
    if (!Number.isInteger(p) || !allowed.has(p) || used.has(p)) continue;
    used.add(p);
    skipped.push({ page: p, reason: cleanText(item.reason, 120) || "Non-examinable slide" });
  }

  return {
    courseTitle: cleanText(raw?.courseTitle, 120) || undefined,
    units,
    skipped,
  };
}

/**
 * Expands raw teaching units grouped into sections into the full Duolingo-style trail:
 * - Teaching units (`lesson` / `illustration`)
 * - Immediate practice `activity` nodes after every 1–2 teaching units
 * - End-of-section `exam` milestone node at the end of every section
 * - Final course `recap` milestone node once the whole deck is mapped
 *
 * While the deck is still being mapped the last section is open: the next window may add units to it,
 * so its trailing practice and its exam are left out until it closes. That keeps every node id stable
 * across windows, so saved progress and cached levels never land on a different level.
 */
function compileTrailSections(
  rawSections: Array<{ title: string; summary: string; units: NormalizedUnit[] }>,
  pageByNumber: ReadonlyMap<number, { hasDiagram: boolean }>,
  courseComplete: boolean,
): PlanSection[] {
  const sections: PlanSection[] = [];
  let nodeCounter = 0;
  const allCoursePages = new Set<number>();
  const allCourseConcepts: string[] = [];

  for (let sIdx = 0; sIdx < rawSections.length; sIdx++) {
    const rawSec = rawSections[sIdx];
    const sectionOpen = !courseComplete && sIdx === rawSections.length - 1;
    const sectionId = `sec-${sIdx + 1}`;
    const nodes: PlanTrailNode[] = [];
    const sectionPages = new Set<number>();
    const sectionConcepts: string[] = [];
    let pendingForPractice: NormalizedUnit[] = [];

    const flushPracticeActivity = () => {
      if (!pendingForPractice.length) return;
      const pages = Array.from(new Set(pendingForPractice.flatMap((u) => u.pages))).sort((a, b) => a - b);
      const concepts = Array.from(new Set(pendingForPractice.flatMap((u) => u.concepts))).slice(0, 8);
      nodeCounter += 1;
      nodes.push({
        id: `node-${nodeCounter}`,
        index: nodeCounter,
        sectionId,
        kind: "activity",
        title: pendingForPractice.length === 1
          ? `Practice: ${pendingForPractice[0].title}`
          : `Practice: ${pendingForPractice[0].title} & ${pendingForPractice[pendingForPractice.length - 1].title}`,
        goal: `Test your understanding of ${concepts.slice(0, 3).join(", ")} with varied interactive drills.`,
        pages,
        concepts,
        hasDiagram: pages.some((p) => pageByNumber.get(p)?.hasDiagram),
        estimatedMinutes: 3,
      });
      pendingForPractice = [];
    };

    for (let uIdx = 0; uIdx < rawSec.units.length; uIdx++) {
      const unit = rawSec.units[uIdx];
      unit.pages.forEach((p) => {
        sectionPages.add(p);
        allCoursePages.add(p);
      });
      unit.concepts.forEach((c) => {
        if (!sectionConcepts.includes(c)) sectionConcepts.push(c);
        if (!allCourseConcepts.includes(c)) allCourseConcepts.push(c);
      });

      nodeCounter += 1;
      nodes.push({
        id: `node-${nodeCounter}`,
        index: nodeCounter,
        sectionId,
        kind: unit.kind,
        title: unit.title,
        goal: unit.goal,
        pages: unit.pages,
        concepts: unit.concepts,
        hasDiagram: unit.pages.some((p) => pageByNumber.get(p)?.hasDiagram),
        estimatedMinutes: unit.estimatedMinutes,
      });

      pendingForPractice.push(unit);
      // An interactive practice node after every 2 teaching units; a closed section flushes the odd one out below.
      if (pendingForPractice.length >= 2) {
        flushPracticeActivity();
      }
    }
    if (!sectionOpen) flushPracticeActivity();

    // End-of-section comprehensive examination milestone.
    if (sectionPages.size > 0 && !sectionOpen) {
      const sortedSecPages = Array.from(sectionPages).sort((a, b) => a - b);
      nodeCounter += 1;
      nodes.push({
        id: `node-${nodeCounter}`,
        index: nodeCounter,
        sectionId,
        kind: "exam",
        title: `${rawSec.title} — Section Exam`,
        goal: `Comprehensive assessment covering all concepts in ${rawSec.title} plus cumulative revision.`,
        pages: sortedSecPages,
        concepts: sectionConcepts.slice(0, 16),
        hasDiagram: sortedSecPages.some((p) => pageByNumber.get(p)?.hasDiagram),
        estimatedMinutes: Math.max(5, Math.min(12, sortedSecPages.length)),
        milestone: true,
      });
    }

    sections.push({
      id: sectionId,
      title: rawSec.title,
      summary: rawSec.summary || `Covers ${sectionConcepts.slice(0, 4).join(", ")}`,
      nodes,
    });
  }

  // Final course recap & cumulative mastery milestone when all pages are mapped.
  if (courseComplete && sections.length > 0 && allCoursePages.size > 0) {
    const lastSection = sections[sections.length - 1];
    nodeCounter += 1;
    lastSection.nodes.push({
      id: `node-${nodeCounter}`,
      index: nodeCounter,
      sectionId: lastSection.id,
      kind: "recap",
      title: "Final Course Recap & Mastery Exam",
      goal: "Reconstruct the entire course as one connected mental map and pass the cumulative final examination.",
      pages: Array.from(allCoursePages).sort((a, b) => a - b),
      concepts: allCourseConcepts.slice(0, 24),
      hasDiagram: false,
      estimatedMinutes: 12,
      milestone: true,
    });
  }

  return sections;
}

interface BuildCourseMapOptions {
  workstation: WorkstationRecord;
  providerId: ProviderId;
  model: string;
  store?: PlanStore;
  windowSize?: number;
  signal?: AbortSignal;
  onProgress?: (event: {
    stage: "extracting" | "mapping" | "patching" | "ready";
    message: string;
    extractedPages: number;
    mappedThroughPage: number;
    totalPages: number;
    map?: CoursePlanMap;
  }) => void;
  /** Injected for unit tests to avoid calling real CLIs. */
  callModelJson?: <T>(req: { systemPrompt: string; prompt: string; label: string }) => Promise<T>;
  extractPages?: typeof extractDocumentPages;
}

/**
 * Builds (or resumes/rebuilds) a complete zero-skip CoursePlanMap in sequential 20-page windows.
 * Saves after EVERY window so the UI can show Window 1's trail immediately while later windows finish.
 */
export async function buildCourseMap(options: BuildCourseMapOptions): Promise<CoursePlanMap> {
  const { workstation, providerId, model, signal } = options;
  const store = options.store ?? getSharedPlanStore();
  const windowSize = Math.max(5, Math.min(25, options.windowSize ?? PLAN_WINDOW_SIZE));
  const fastModel = pickCourseMapModel(providerId) ?? model;
  const extract = options.extractPages ?? extractDocumentPages;
  const callModel =
    options.callModelJson ??
    (<T>(req: { systemPrompt: string; prompt: string; label: string }) =>
      runPlanModelJson<T>({
        providerId,
        model: fastModel,
        systemPrompt: req.systemPrompt,
        prompt: req.prompt,
        fast: true,
        signal,
        label: req.label,
      }));

  const totalPages = Math.max(1, workstation.pageCount);
  const rawSections: Array<{ title: string; summary: string; units: NormalizedUnit[] }> = [];
  const allSkipped: PlanSkippedPage[] = [];
  const pageByNumber = new Map<number, ExtractedSlidePage>();
  let courseTitle = workstation.name;
  let extractedTotal = 0;
  let firstStart = 1;
  // Pages mapped by an earlier, interrupted build: only whether each has a diagram is needed again.
  const resumedPages = new Map<number, { hasDiagram: boolean }>();

  const saved = await store.getMap(workstation.fingerprint);
  if (saved && saved.status === "building" && saved.pageCount === totalPages && saved.mappedThroughPage > 0 && saved.mappedThroughPage < totalPages) {
    courseTitle = saved.title;
    allSkipped.push(...saved.skippedPages);
    for (const section of saved.sections) {
      const units = section.nodes
        .filter((node): node is PlanTrailNode & { kind: NormalizedUnit["kind"] } => node.kind === "lesson" || node.kind === "illustration")
        .map((node): NormalizedUnit => {
          for (const page of node.pages) resumedPages.set(page, { hasDiagram: node.hasDiagram });
          return {
            sectionTitle: section.title,
            sectionSummary: section.summary,
            continuePreviousSection: false,
            title: node.title,
            goal: node.goal,
            kind: node.kind,
            pages: node.pages,
            concepts: node.concepts,
            estimatedMinutes: node.estimatedMinutes,
          };
        });
      if (units.length) rawSections.push({ title: section.title, summary: section.summary, units });
    }
    firstStart = saved.mappedThroughPage + 1;
    extractedTotal = saved.mappedThroughPage;
    console.info("[PlanMap] resuming an interrupted build", {
      workstationId: workstation.id,
      mappedThroughPage: saved.mappedThroughPage,
      totalPages,
    });
  }

  const currentMapSnapshot = (mappedThrough: number, status: CoursePlanMap["status"]): CoursePlanMap => ({
    version: 1,
    fingerprint: workstation.fingerprint,
    workstationId: workstation.id,
    title: courseTitle,
    pageCount: totalPages,
    mappedThroughPage: mappedThrough,
    status,
    updatedAt: new Date().toISOString(),
    sections: compileTrailSections(rawSections, new Map([...resumedPages, ...pageByNumber]), status === "ready"),
    skippedPages: [...allSkipped].sort((a, b) => a.page - b.page),
  });

  for (let start = firstStart; start <= totalPages; start += windowSize) {
    if (signal?.aborted) throw new DOMException("Plan map generation cancelled.", "AbortError");
    const end = Math.min(totalPages, start + windowSize - 1);
    const expectedPages = Array.from({ length: end - start + 1 }, (_, i) => start + i);

    options.onProgress?.({
      stage: "extracting",
      message: `Reading slides ${start}–${end} of ${totalPages} locally…`,
      extractedPages: extractedTotal,
      mappedThroughPage: start - 1,
      totalPages,
    });

    const pages = await extract(workstation, {
      startPage: start,
      endPage: end,
      signal,
      onPageDone: ({ page }) => {
        extractedTotal = Math.max(extractedTotal, page);
        options.onProgress?.({
          stage: "extracting",
          message: `Extracted slide ${page} of ${totalPages}…`,
          extractedPages: extractedTotal,
          mappedThroughPage: start - 1,
          totalPages,
        });
      },
    });
    for (const p of pages) pageByNumber.set(p.page, p);

    options.onProgress?.({
      stage: "mapping",
      message: `Planning lessons for slides ${start}–${end}…`,
      extractedPages: extractedTotal,
      mappedThroughPage: start - 1,
      totalPages,
    });

    const lastSection = rawSections[rawSections.length - 1];
    const lastUnit = lastSection?.units[lastSection.units.length - 1];
    const previousContext =
      lastSection && lastUnit
        ? {
            sectionTitle: lastSection.title,
            lastUnitTitle: lastUnit.title,
            lastPage: lastUnit.pages[lastUnit.pages.length - 1],
          }
        : null;

    const windowRequest = {
      systemPrompt: WINDOW_SYSTEM_PROMPT,
      prompt: buildWindowPrompt(courseTitle, pages, previousContext),
      label: `map-window-${start}-${end}`,
    };
    let rawWindow: RawWindowResponse;
    try {
      rawWindow = await callModel<RawWindowResponse>(windowRequest);
    } catch (err) {
      if (signal?.aborted) throw err;
      // One bad reply (unparseable JSON, a CLI hiccup) should not end the whole build.
      console.warn("[PlanMap] window call failed; trying once more", {
        start,
        end,
        error: err instanceof Error ? err.message : String(err),
      });
      rawWindow = await callModel<RawWindowResponse>(windowRequest);
    }

    const { courseTitle: suggestedTitle, units, skipped } = sanitizeWindowResponse(rawWindow, expectedPages, pageByNumber);
    if (start === 1 && suggestedTitle) courseTitle = suggestedTitle;

    // Deterministic zero-skip coverage gate: catch any page the model omitted.
    let missing = findMissingWindowPages(expectedPages, units, skipped);
    if (missing.length > 0) {
      options.onProgress?.({
        stage: "patching",
        message: `Recovering ${missing.length} unmapped slide(s) in ${start}–${end}…`,
        extractedPages: extractedTotal,
        mappedThroughPage: start - 1,
        totalPages,
      });
      try {
        const patchRaw = await callModel<RawPatchResponse>({
          systemPrompt: PATCH_SYSTEM_PROMPT,
          prompt: buildPatchPrompt(
            missing.map((p) => pageByNumber.get(p)!).filter(Boolean),
            units.map((u, index) => ({ index, title: u.title, pages: u.pages })),
          ),
          label: `map-patch-${start}-${end}`,
        });
        const missingSet = new Set(missing);
        for (const pl of Array.isArray(patchRaw?.placements) ? patchRaw.placements : []) {
          if (!isRecord(pl)) continue;
          const p = Number(pl.page);
          if (!Number.isInteger(p) || !missingSet.has(p)) continue;
          missingSet.delete(p);
          if (pl.action === "skip") {
            skipped.push({ page: p, reason: cleanText(pl.reason, 120) || "Non-examinable slide" });
          } else if (
            pl.action === "attach" &&
            typeof pl.targetUnitIndex === "number" &&
            units[pl.targetUnitIndex]
          ) {
            units[pl.targetUnitIndex].pages = Array.from(new Set([...units[pl.targetUnitIndex].pages, p])).sort((a, b) => a - b);
          } else {
            const pageInfo = pageByNumber.get(p);
            const title = (cleanText(pl.title, 100) || pageInfo?.title || `Slide ${p}`).slice(0, 100);
            const concepts = cleanConcepts(pl.concepts, 4);
            units.push({
              sectionTitle: units[units.length - 1]?.sectionTitle ?? lastSection?.title ?? "Core Concepts",
              sectionSummary: "",
              continuePreviousSection: true,
              title,
              goal: cleanText(pl.goal, 180) || `Understand ${title}`.slice(0, 180),
              kind: pageInfo?.hasDiagram ? "illustration" : "lesson",
              pages: [p],
              concepts: concepts.length ? concepts : [title],
              estimatedMinutes: 3,
            });
          }
        }
      } catch (err) {
        console.warn("[PlanMap] patch call failed; falling back to deterministic placement", {
          start,
          end,
          missing,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      // Hard deterministic guarantee: any page still unplaced after patch gets a dedicated unit (or skip if empty).
      missing = findMissingWindowPages(expectedPages, units, skipped);
      for (const p of missing) {
        const info = pageByNumber.get(p);
        if (!info || (!info.text.trim() && !info.hasDiagram)) {
          skipped.push({ page: p, reason: "Blank slide" });
        } else {
          units.push({
            sectionTitle: units[units.length - 1]?.sectionTitle ?? lastSection?.title ?? "Core Concepts",
            sectionSummary: "",
            continuePreviousSection: true,
            title: info.title,
            goal: `Understand ${info.title}`,
            kind: info.hasDiagram ? "illustration" : "lesson",
            pages: [p],
            concepts: [info.title],
            estimatedMinutes: 3,
          });
        }
      }
      units.sort((a, b) => a.pages[0] - b.pages[0]);
    }

    allSkipped.push(...skipped);

    // Merge units into sections while preserving chronological order.
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      const currentSection = rawSections[rawSections.length - 1];
      const shouldContinue =
        currentSection &&
        ((i === 0 && unit.continuePreviousSection) ||
          currentSection.title.toLowerCase() === unit.sectionTitle.toLowerCase());
      if (shouldContinue) {
        currentSection.units.push(unit);
      } else {
        rawSections.push({
          title: unit.sectionTitle,
          summary: unit.sectionSummary,
          units: [unit],
        });
      }
    }

    const isDone = end >= totalPages;
    const snapshot = currentMapSnapshot(end, isDone ? "ready" : "building");
    await store.saveMap(snapshot);
    options.onProgress?.({
      stage: isDone ? "ready" : "mapping",
      message: isDone
        ? `Course trail ready (${snapshot.sections.reduce((n, s) => n + s.nodes.length, 0)} levels).`
        : `Mapped slides 1–${end} of ${totalPages} — first lessons ready!`,
      extractedPages: extractedTotal,
      mappedThroughPage: end,
      totalPages,
      map: snapshot,
    });
  }

  return (await store.getMap(workstation.fingerprint)) ?? currentMapSnapshot(totalPages, "ready");
}
