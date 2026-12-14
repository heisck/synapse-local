import type { PageAnalysis } from "@/lib/documents/document-types";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

/** A 25-page physiology PDF, open on page 1. */
export const PHYSIOLOGY_WORKSTATION: WorkstationRecord = {
  id: "ws-1",
  name: "Physiology II",
  filePath: "/tmp/phys.pdf",
  format: "pdf",
  fingerprint: "a".repeat(64),
  pageCount: 25,
  currentPage: 1,
  active: true,
  createdAt: "2026-11-18T00:00:00Z",
  lastOpenedAt: "2026-11-18T00:00:00Z",
};

/** Page 12 of it, read: a heading and one worked example. */
export const ACTION_POTENTIAL_PAGE: PageAnalysis = {
  page: 12,
  format: "pdf",
  size: { width: 1280, height: 720 },
  mode: "digital-crop",
  lines: [{ text: "Action Potential", position: { x: 0.08, y: 0.05, width: 0.7, height: 0.1 } }],
  elements: [
    { id: "heading_1", type: "heading", text: "Action Potential", box: { x: 0.08, y: 0.05, width: 0.7, height: 0.1 } },
    { id: "example_1", type: "example", text: "Example 1: Na+ influx", box: { x: 0.12, y: 0.45, width: 0.5, height: 0.25 } },
  ],
  rawText: "Action Potential\nExample 1: Na+ influx",
  timingsMs: { totalMs: 25 },
  rssMb: 95,
  peakMb: 110,
  engineVersion: "synapse-local-ocr-v1",
};
