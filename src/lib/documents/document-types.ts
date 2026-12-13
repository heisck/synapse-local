export type DocumentKind = "pdf" | "pptx" | "image";

export interface NormalizedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DocumentLine {
  text: string;
  position: NormalizedBox;
}

export type DocumentElementType =
  | "heading"
  | "text"
  | "example"
  | "diagram"
  | "picture"
  | "chart"
  | "table"
  | "formula"
  | "code"
  | "caption"
  | "contents"
  | "reference"
  | "seal";

export interface DocumentElement {
  id: string;
  type: DocumentElementType;
  text: string;
  box: NormalizedBox;
}

export interface PageAnalysis {
  page: number;
  format: DocumentKind;
  size: { width: number; height: number };
  mode: "digital-fast" | "digital-crop" | "scan-neural" | "pptx-hybrid" | "image-neural";
  lines: DocumentLine[];
  elements: DocumentElement[];
  rawText: string;
  /** True when the page has raster images, dense vector paths (>25), or diagram/chart elements. */
  hasDiagram?: boolean;
  /** Number of vector drawing paths found on a PDF page (used to spot vector flowcharts/diagrams). */
  vectorPathCount?: number;
  timingsMs: Record<string, number>;
  rssMb: number;
  peakMb: number;
  engineVersion: string;
}

export interface DocMetadata {
  format: DocumentKind;
  pageCount: number;
  fileSizeBytes: number;
  mtimeMs: number;
}

export interface RenderedPage {
  page: number;
  mimeType: "image/png";
  width: number;
  height: number;
  imageBase64: string;
  rssMb: number;
  peakMb: number;
}
