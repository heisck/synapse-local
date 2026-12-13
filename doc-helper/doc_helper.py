# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = [
#   "onnxruntime>=1.20",
#   "pypdfium2>=4.30",
#   "numpy>=2",
#   "pillow>=10",
#   "scipy>=1.13",
# ]
# ///
"""Fast, memory-bounded local document, OCR, and layout-labelling worker for Synapse Local.

Reads NDJSON commands from stdin and writes NDJSON responses to stdout (never logs page text).
Processes strictly one page at a time, frees image/tensor buffers after each page, disables
ONNX Runtime CPU memory arena hoarding, and cancels outdated work immediately on `cancel`.
"""

from __future__ import annotations

import base64
import gc
import io
import json
import os
import queue
import re
import sys
import threading
import time
from pathlib import Path
from typing import Any

try:
    import resource
except ImportError:  # Windows does not ship Unix's `resource` module.
    resource = None  # type: ignore[assignment]

import numpy as np
import onnxruntime as ort
import pypdfium2 as pdfium
import pypdfium2.raw as raw
from PIL import Image
from scipy import ndimage

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pptx_reader import MAX_IMAGE_PIXELS, SafePptxDocument  # noqa: E402

ENGINE_VERSION = "synapse-local-ocr-v1"
MAX_DET_SIDE = 1280
MAX_RENDER_SIDE = 1400
REC_HEIGHT = 48
REC_BATCH_MAX = 4
LABEL_SIZE = 800
READ_SCALE = 150.0 / 72.0

MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)

DOCLAYOUT_LABELS = (
    "paragraph_title", "image", "text", "number", "abstract", "content", "figure_title",
    "formula", "table", "reference", "doc_title", "footnote", "header", "algorithm",
    "footer", "seal", "chart", "formula_number", "aside_text", "reference_content",
)
LABEL_TO_TYPE = {
    "doc_title": "heading",
    "paragraph_title": "heading",
    "image": "picture",
    "table": "table",
    "chart": "chart",
    "formula": "formula",
    "algorithm": "code",
    "figure_title": "caption",
    "content": "contents",
    "reference": "reference",
    "reference_content": "reference",
    "seal": "seal",
    "text": "text",
    "abstract": "text",
}

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def log(msg: str) -> None:
    print(f"[DocHelper] {msg}", file=sys.stderr, flush=True)


def memory_mb() -> tuple[float, float]:
    peak = 0.0
    if resource is not None:
        raw_peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        peak = raw_peak / (1024.0 * 1024.0) if sys.platform == "darwin" else raw_peak / 1024.0
    rss = peak
    try:
        for line in Path("/proc/self/status").read_text(encoding="utf-8").splitlines():
            if line.startswith("VmRSS:"):
                rss = int(line.split()[1]) / 1024.0
                break
    except OSError:
        pass
    return round(rss, 1), round(peak, 1)


def resolve_models_dir() -> Path:
    here = Path(__file__).resolve().parent
    cache_home = Path(os.environ.get("XDG_CACHE_HOME") or (Path.home() / ".cache"))
    candidates = []
    if env := os.environ.get("SYNAPSE_OCR_MODELS_DIR"):
        candidates.append(Path(env))
    candidates.extend([
        here / "models",
        cache_home / "synapse-local" / "ocr-models",
        here.parents[1] / "synapse" / "public" / "helpers",
    ])
    for cand in candidates:
        tiny = cand / "reader-ppocrv6-tiny"
        lab = cand / "labeller-plusl-w8" / "model.onnx"
        if (tiny / "det.onnx").is_file() and (tiny / "rec.onnx").is_file() and (tiny / "dict.txt").is_file() and lab.is_file():
            return cand
    raise FileNotFoundError(
        "[DocHelper] OCR/labeller ONNX models not found. Run `synapse-local setup` or set SYNAPSE_OCR_MODELS_DIR."
    )


def _lean_session(path: Path) -> ort.InferenceSession:
    opts = ort.SessionOptions()
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    opts.log_severity_level = 3
    # Prevent ORT from hoarding multi-hundred-MB arenas across dynamic page/line dimensions.
    opts.enable_cpu_mem_arena = False
    opts.enable_mem_pattern = False
    opts.intra_op_num_threads = min(4, os.cpu_count() or 4)
    opts.inter_op_num_threads = 1
    return ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])


def _on_white(image: Image.Image) -> Image.Image:
    if image.mode in ("RGBA", "LA", "P"):
        white = Image.new("RGBA", image.size, "white")
        return Image.alpha_composite(white, image.convert("RGBA")).convert("RGB")
    return image.convert("RGB") if image.mode != "RGB" else image


def usable_native_text(text: str) -> bool:
    s = text.strip()
    if not s:
        return False
    if re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd]", s):
        return False
    return True


def _normalize_text(text: str) -> str:
    return (
        text.replace("\ufb01", "fi")
        .replace("\ufb02", "fl")
        .replace("\ufb00", "ff")
        .replace("\r\n", " ")
        .replace("\n", " ")
        .strip()
    )


def _norm_box(x0: float, y0: float, x1: float, y1: float, w: float, h: float) -> dict[str, float] | None:
    if w <= 0 or h <= 0 or not all(np.isfinite([x0, y0, x1, y1])):
        return None
    left, top = min(1.0, max(0.0, x0 / w)), min(1.0, max(0.0, y0 / h))
    right, bottom = min(1.0, max(0.0, x1 / w)), min(1.0, max(0.0, y1 / h))
    if right <= left or bottom <= top:
        return None
    return {"x": round(left, 5), "y": round(top, 5), "width": round(right - left, 5), "height": round(bottom - top, 5)}


def _iou(a: dict[str, float], b: dict[str, float]) -> float:
    x0, y0 = max(a["x"], b["x"]), max(a["y"], b["y"])
    x1, y1 = min(a["x"] + a["width"], b["x"] + b["width"]), min(a["y"] + a["height"], b["y"] + b["height"])
    inter = max(0.0, x1 - x0) * max(0.0, y1 - y0)
    union = a["width"] * a["height"] + b["width"] * b["height"] - inter
    return inter / union if union > 0 else 0.0


def _merge_overlapping_boxes(boxes: list[dict[str, float]], iou_thresh: float = 0.25) -> list[dict[str, float]]:
    merged: list[dict[str, float]] = []
    for box in boxes:
        bx0, by0, bx1, by1 = box["x"], box["y"], box["x"] + box["width"], box["y"] + box["height"]
        did_merge = False
        for idx, cur in enumerate(merged):
            cx0, cy0, cx1, cy1 = cur["x"], cur["y"], cur["x"] + cur["width"], cur["y"] + cur["height"]
            ix0, iy0, ix1, iy1 = max(bx0, cx0), max(by0, cy0), min(bx1, cx1), min(by1, cy1)
            inter = max(0.0, ix1 - ix0) * max(0.0, iy1 - iy0)
            min_area = min(box["width"] * box["height"], cur["width"] * cur["height"])
            if min_area > 0 and (inter / min_area >= iou_thresh or _iou(box, cur) >= iou_thresh):
                nx0, ny0, nx1, ny1 = min(bx0, cx0), min(by0, cy0), max(bx1, cx1), max(by1, cy1)
                merged[idx] = {"x": nx0, "y": ny0, "width": nx1 - nx0, "height": ny1 - ny0}
                did_merge = True
                break
        if not did_merge:
            merged.append(dict(box))
    return merged


def _detected_boxes(prob: np.ndarray, sx: float, sy: float, thresh: float = 0.2, box_thresh: float = 0.4, unclip: float = 1.4) -> list[list[float]]:
    if prob.ndim != 2 or prob.size == 0 or prob.size > 16_000_000:
        raise ValueError("[DocHelper] Invalid OCR detection map")
    height, width = prob.shape
    regions, count = ndimage.label(prob.astype(np.float64) > thresh)
    if not count:
        return []
    means = ndimage.mean(prob, regions, index=np.arange(1, count + 1))
    boxes: list[list[float]] = []
    for index, found in enumerate(ndimage.find_objects(regions)):
        ys, xs = found
        x0, x1, y0, y1 = xs.start, xs.stop - 1, ys.start, ys.stop - 1
        w, h = x1 - x0 + 1, y1 - y0 + 1
        if min(w, h) < 3 or means[index] < box_thresh:
            continue
        grow = (w * h * unclip) / (2.0 * (w + h))
        boxes.append([
            max(0.0, (x0 - grow) * sx),
            max(0.0, (y0 - grow) * sy),
            min(width * sx, (x1 + 1 + grow) * sx),
            min(height * sy, (y1 + 1 + grow) * sy),
        ])
    return sorted(boxes, key=lambda b: (b[1], b[0]))


def _decode_ctc(logits: np.ndarray, dictionary: list[str]) -> str:
    if logits.ndim != 2 or logits.shape[1] != len(dictionary):
        raise ValueError("[DocHelper] Recognition logits do not match dictionary")
    best = np.where(np.isnan(logits), -np.inf, logits).argmax(axis=1)
    keep = (best != 0) & np.concatenate(([True], best[1:] != best[:-1]))
    return "".join(dictionary[i] for i in best[keep])


def _missing_boxes(boxes_px: list[list[float]], known: list[dict[str, Any]], w: int, h: int) -> list[list[float]]:
    if not known:
        return boxes_px
    out: list[list[float]] = []
    for x0, y0, x1, y1 in boxes_px:
        area = (x1 - x0) * (y1 - y0)
        if area <= 0:
            continue
        covered = 0.0
        for line in known:
            pos = line["position"]
            kx0, ky0 = pos["x"] * w, pos["y"] * h
            kx1, ky1 = kx0 + pos["width"] * w, ky0 + pos["height"] * h
            iw = min(x1, kx1) - max(x0, kx0)
            ih = min(y1, ky1) - max(y0, ky0)
            if iw > 0 and ih > 0:
                covered += iw * ih
        if covered < 0.3 * area:
            out.append([x0, y0, x1, y1])
    return out


class OcrEngine:
    """Lazy-loaded, memory-bounded ONNX OCR + DocLayout engine."""

    def __init__(self, models_dir: Path) -> None:
        self.models_dir = models_dir
        self._det: ort.InferenceSession | None = None
        self._rec: ort.InferenceSession | None = None
        self._dict: list[str] | None = None
        self._labeller: ort.InferenceSession | None = None

    def _ensure_ocr(self) -> None:
        if self._det is not None and self._rec is not None and self._dict is not None:
            return
        tiny = self.models_dir / "reader-ppocrv6-tiny"
        chars = (tiny / "dict.txt").read_text(encoding="utf-8").replace("\r", "").removesuffix("\n").split("\n")
        self._dict = ["", *chars, " "]
        self._det = _lean_session(tiny / "det.onnx")
        self._rec = _lean_session(tiny / "rec.onnx")
        log("Loaded ppocrv6-tiny (lean ORT)")

    def _ensure_labeller(self) -> ort.InferenceSession:
        if self._labeller is None:
            self._labeller = _lean_session(self.models_dir / "labeller-plusl-w8" / "model.onnx")
            log("Loaded labeller-plusl-w8 (lean ORT)")
        return self._labeller

    def read_image(self, image: Image.Image, cancel: threading.Event, known_lines: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
        self._ensure_ocr()
        assert self._det is not None and self._rec is not None and self._dict is not None
        if cancel.is_set():
            return []

        rgb = _on_white(image)
        factor = min(1.0, MAX_DET_SIDE / max(rgb.size))
        dw = max(32, int(np.floor(rgb.width * factor / 32.0 + 0.5)) * 32)
        dh = max(32, int(np.floor(rgb.height * factor / 32.0 + 0.5)) * 32)
        resized = rgb.resize((dw, dh), Image.BILINEAR)
        pixels = np.asarray(resized, np.float32) / 255.0
        det_tensor = np.transpose((pixels - MEAN) / STD, (2, 0, 1))[None]
        sx, sy = rgb.width / dw, rgb.height / dh
        del resized, pixels

        prob = self._det.run(None, {self._det.get_inputs()[0].name: det_tensor})[0]
        del det_tensor
        if cancel.is_set():
            return []

        boxes = _detected_boxes(np.asarray(prob).reshape(prob.shape[-2:]), sx, sy)
        del prob
        if known_lines:
            boxes = _missing_boxes(boxes, known_lines, rgb.width, rgb.height)
        if not boxes:
            return []

        # Sort by target aspect width so small batches share width with minimal zero-padding.
        items: list[tuple[int, int, list[float]]] = []
        for idx, box in enumerate(boxes):
            x0, y0, x1, y1 = box
            tw = min(3200, max(32, int(np.ceil(REC_HEIGHT * (x1 - x0) / max(1.0, y1 - y0) / 8.0) * 8)))
            items.append((tw, idx, box))
        items.sort(key=lambda x: x[0])

        texts = [""] * len(boxes)
        rec_in = self._rec.get_inputs()[0].name
        i = 0
        while i < len(items):
            if cancel.is_set():
                return []
            base_w = items[i][0]
            group = [items[i]]
            i += 1
            while i < len(items) and len(group) < REC_BATCH_MAX and items[i][0] <= base_w * 1.35:
                group.append(items[i])
                i += 1
            max_w = max(g[0] for g in group)
            batch = np.zeros((len(group), 3, REC_HEIGHT, max_w), np.float32)
            for b, (tw, _, box) in enumerate(group):
                crop = rgb.resize((tw, REC_HEIGHT), Image.BILINEAR, box=tuple(box))
                batch[b, :, :, :tw] = np.transpose(np.asarray(crop, np.float32) / 255.0 * 2.0 - 1.0, (2, 0, 1))
            preds = self._rec.run(None, {rec_in: batch})[0]
            del batch
            for b, (_, orig_idx, _) in enumerate(group):
                texts[orig_idx] = _decode_ctc(preds[b], self._dict).strip()

        out: list[dict[str, Any]] = []
        for box, txt in zip(boxes, texts):
            pos = _norm_box(box[0], box[1], box[2], box[3], rgb.width, rgb.height)
            if txt and pos:
                out.append({"text": txt, "position": pos})
        return out

    def label_image(self, image: Image.Image, cancel: threading.Event, threshold: float = 0.45) -> list[dict[str, Any]]:
        if cancel.is_set():
            return []
        sess = self._ensure_labeller()
        rgb = _on_white(image).resize((LABEL_SIZE, LABEL_SIZE), Image.BILINEAR)
        pixels = np.asarray(rgb, np.float32) / 255.0
        size = np.array([[LABEL_SIZE, LABEL_SIZE]], np.float32)
        feed = {"im_shape": size, "image": np.transpose(pixels, (2, 0, 1))[None], "scale_factor": size}
        del rgb, pixels
        rows = np.asarray(sess.run(None, feed)[0], np.float32)
        del feed
        if rows.ndim != 2 or rows.shape[1] < 6:
            return []
        parts: list[dict[str, Any]] = []
        for label_id, score, *box in rows[:, :6].tolist():
            idx = int(label_id) if np.isfinite(label_id) and label_id == int(label_id) else -1
            raw_label = DOCLAYOUT_LABELS[idx] if 0 <= idx < len(DOCLAYOUT_LABELS) else ""
            el_type = LABEL_TO_TYPE.get(raw_label)
            if not el_type or score < threshold or not all(np.isfinite(box)):
                continue
            x0, y0, x1, y1 = (min(1.0, max(0.0, v)) for v in box)
            if x1 <= x0 or y1 <= y0:
                continue
            parts.append({
                "type": el_type,
                "box": {"x": round(x0, 5), "y": round(y0, 5), "width": round(x1 - x0, 5), "height": round(y1 - y0, 5)},
                "score": round(float(score), 3),
            })
        return parts


def _classify_text_block(text: str, font_size: float, median_fs: float, is_title: bool = False) -> str:
    if is_title or (font_size >= median_fs * 1.25 and len(text) <= 180):
        return "heading"
    if re.match(r"^(?:example|exercise|problem|definition|theorem|lemma|corollary|proof)\s*\d*[:.\s]", text, re.I):
        return "example"
    if re.match(r"^(?:fig(?:ure)?|table|chart|diagram)\s*\d+[:.\s]", text, re.I):
        return "caption"
    if re.match(r"^(?:def |class |import |from |const |let |function |return |for |while |if )", text):
        return "code"
    return "text"


def _union_box(a: dict[str, float], b: dict[str, float]) -> dict[str, float]:
    x0, y0 = min(a["x"], b["x"]), min(a["y"], b["y"])
    x1 = max(a["x"] + a["width"], b["x"] + b["width"])
    y1 = max(a["y"] + a["height"], b["y"] + b["height"])
    return {"x": round(x0, 5), "y": round(y0, 5), "width": round(x1 - x0, 5), "height": round(y1 - y0, 5)}


def _cluster_lines_to_elements(lines: list[dict[str, Any]], median_fs: float) -> list[dict[str, Any]]:
    """Groups adjacent body lines into coherent paragraphs/blocks instead of emitting per-line fragments."""
    ordered = sorted(lines, key=lambda l: (round(l["position"]["y"], 2), l["position"]["x"]))
    blocks: list[dict[str, Any]] = []
    for line in ordered:
        txt = line["text"].strip()
        if not txt:
            continue
        pos = line["position"]
        fs = float(line.get("fontSize") or median_fs)
        kind = _classify_text_block(txt, fs, median_fs, bool(line.get("isTitle")))
        # Skip tiny isolated page numbers / running headers unless nothing else exists
        if len(ordered) > 3 and (pos["y"] > 0.93 or pos["y"] + pos["height"] < 0.05) and len(txt) < 40 and kind == "text":
            continue
        if blocks and blocks[-1]["type"] == kind and kind == "text":
            prev = blocks[-1]["box"]
            v_gap = pos["y"] - (prev["y"] + prev["height"])
            x_close = abs(pos["x"] - prev["x"]) <= 0.12 or (
                pos["x"] < prev["x"] + prev["width"] and pos["x"] + pos["width"] > prev["x"]
            )
            if -0.015 <= v_gap <= 0.025 and x_close and abs(fs - blocks[-1]["_fs"]) <= max(2.0, median_fs * 0.2):
                blocks[-1]["text"] += f" {txt}"
                blocks[-1]["box"] = _union_box(prev, pos)
                continue
        blocks.append({"type": kind, "text": txt, "box": dict(pos), "_fs": fs})

    for b in blocks:
        b.pop("_fs", None)
    return blocks


def build_elements(
    native_lines: list[dict[str, Any]],
    ocr_lines: list[dict[str, Any]],
    image_boxes: list[dict[str, float]],
    tables: list[dict[str, Any]] | None = None,
    neural_parts: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Builds reading-order semantic elements with deterministic IDs (`heading_1`, `diagram_1`, ...)."""
    raw_elements: list[dict[str, Any]] = []
    all_lines = native_lines + ocr_lines

    if neural_parts:
        assigned: set[int] = set()
        for part in sorted(neural_parts, key=lambda p: (round(p["box"]["y"], 2), p["box"]["x"])):
            pb = part["box"]
            px0, py0, px1, py1 = pb["x"], pb["y"], pb["x"] + pb["width"], pb["y"] + pb["height"]
            inside: list[str] = []
            for idx, line in enumerate(all_lines):
                lp = line["position"]
                cx, cy = lp["x"] + lp["width"] / 2, lp["y"] + lp["height"] / 2
                if px0 <= cx <= px1 and py0 <= cy <= py1:
                    inside.append(line["text"])
                    assigned.add(idx)
            el_type = part["type"]
            if el_type == "picture" and inside:
                el_type = "diagram"
            raw_elements.append({"type": el_type, "text": " ".join(inside).strip(), "box": pb})
        leftover = [line for idx, line in enumerate(all_lines) if idx not in assigned]
        raw_elements.extend(_cluster_lines_to_elements(leftover, 12.0))
    else:
        sizes = [float(l["fontSize"]) for l in native_lines if l.get("fontSize", 0) > 0]
        median_fs = float(np.median(sizes)) if sizes else 12.0

        for ib in image_boxes:
            ix0, iy0, ix1, iy1 = ib["x"], ib["y"], ib["x"] + ib["width"], ib["y"] + ib["height"]
            inside = []
            for line in ocr_lines:
                lp = line["position"]
                cx, cy = lp["x"] + lp["width"] / 2, lp["y"] + lp["height"] / 2
                if ix0 <= cx <= ix1 and iy0 <= cy <= iy1:
                    inside.append(line["text"])
            raw_elements.append({
                "type": "diagram" if inside else "picture",
                "text": " | ".join(inside),
                "box": ib,
            })

        for tbl in tables or []:
            raw_elements.append({"type": "table", "text": tbl["text"], "box": tbl["box"]})

        raw_elements.extend(_cluster_lines_to_elements(native_lines, median_fs))

    raw_elements.sort(key=lambda e: (round(e["box"]["y"], 2), e["box"]["x"]))
    counts: dict[str, int] = {}
    final: list[dict[str, Any]] = []
    for el in raw_elements:
        kind = el["type"]
        counts[kind] = counts.get(kind, 0) + 1
        final.append({"id": f"{kind}_{counts[kind]}", "type": kind, "text": el["text"], "box": el["box"]})
    return final


def _render_pdf_page(page: Any, max_side: int) -> Image.Image:
    w, h = page.get_size()
    scale = min(READ_SCALE, max_side / max(1.0, max(w, h)))
    rw = min(max_side, max(1, int(np.ceil(w * scale))))
    rh = min(max_side, max(1, int(np.ceil(h * scale))))
    bitmap = pdfium.PdfBitmap.new_native(rw, rh, raw.FPDFBitmap_BGR)
    bitmap.fill_rect((255, 255, 255, 255), 0, 0, rw, rh)
    raw.FPDF_RenderPageBitmap(bitmap.raw, page.raw, 0, 0, rw, rh, 0, raw.FPDF_ANNOT)
    img = bitmap.to_pil()
    bitmap.close()
    return _on_white(img)


def _extract_pdf_structure(page: Any) -> tuple[list[dict[str, Any]], list[dict[str, float]], tuple[float, float], int]:
    w, h = page.get_size()
    if w <= 0 or h <= 0:
        return [], [], (0.0, 0.0), 0
    tp = page.get_textpage()
    lines: list[dict[str, Any]] = []
    try:
        n_rects = tp.count_rects()
        for i in range(n_rects):
            l, b, r, t = tp.get_rect(i)
            txt = _normalize_text(tp.get_text_bounded(l, b, r, t))
            if not usable_native_text(txt):
                continue
            idx = raw.FPDFText_GetCharIndexAtPos(tp.raw, (l + r) / 2.0, (b + t) / 2.0, 40.0, 40.0)
            fs = float(raw.FPDFText_GetFontSize(tp.raw, idx)) if idx >= 0 else 0.0
            pos = _norm_box(l, h - t, r, h - b, w, h)
            if pos:
                lines.append({"text": txt, "fontSize": round(fs, 1), "position": pos})
    finally:
        tp.close()

    images: list[dict[str, float]] = []
    vector_paths = 0
    for obj in page.get_objects():
        if obj.type == raw.FPDF_PAGEOBJ_IMAGE:
            l, b, r, t = obj.get_bounds()
            pos = _norm_box(l, h - t, r, h - b, w, h)
            if pos and pos["width"] > 0.02 and pos["height"] > 0.02:
                images.append(pos)
        elif obj.type == raw.FPDF_PAGEOBJ_PATH:
            vector_paths += 1
    return lines, _merge_overlapping_boxes(images), (float(w), float(h)), vector_paths


class ActiveDocumentCache:
    """Holds at most ONE open document handle so switching documents closes the previous one immediately."""

    def __init__(self) -> None:
        self._key: tuple[str, int, int] | None = None
        self._kind: str | None = None
        self._doc: Any = None

    def close(self) -> None:
        if self._doc is not None:
            try:
                self._doc.close()
            except Exception:
                pass
            self._doc = None
            self._key = None
            self._kind = None
            gc.collect()

    def open(self, path_str: str) -> tuple[str, Any]:
        path = Path(path_str)
        if not path.is_file():
            raise FileNotFoundError(f"[DocHelper] File does not exist: {path}")
        stat = path.stat()
        key = (str(path.resolve()), stat.st_mtime_ns, stat.st_size)
        if self._key == key and self._doc is not None and self._kind is not None:
            return self._kind, self._doc

        self.close()
        ext = path.suffix.lower()
        if ext == ".pdf":
            self._doc = pdfium.PdfDocument(str(path))
            self._kind = "pdf"
        elif ext == ".pptx":
            self._doc = SafePptxDocument(path)
            self._kind = "pptx"
        elif ext in IMAGE_EXTS:
            with Image.open(path) as im:
                if im.width * im.height > MAX_IMAGE_PIXELS:
                    raise ValueError("[DocHelper] Image exceeds maximum pixel limit")
            self._doc = path
            self._kind = "image"
        else:
            raise ValueError(f"[DocHelper] Unsupported document format: {ext or '(none)'}")
        self._key = key
        return self._kind, self._doc


class DocHelperService:
    """Executes single-page inspection, rendering, OCR, and labelling commands with cancellation."""

    def __init__(self, models_dir: Path | None = None) -> None:
        self._models_dir = models_dir or resolve_models_dir()
        self._engine = OcrEngine(self._models_dir)
        self._docs = ActiveDocumentCache()
        self._cancels: dict[str, threading.Event] = {}
        self._cancels_lock = threading.Lock()

    def register_request(self, req_id: str) -> threading.Event:
        ev = threading.Event()
        with self._cancels_lock:
            self._cancels[req_id] = ev
        return ev

    def cancel_request(self, req_id: str) -> bool:
        with self._cancels_lock:
            ev = self._cancels.get(req_id)
            if ev is not None:
                ev.set()
                return True
            return False

    def finish_request(self, req_id: str) -> None:
        with self._cancels_lock:
            self._cancels.pop(req_id, None)

    def handle(self, req: dict[str, Any], cancel: threading.Event) -> dict[str, Any]:
        cmd = req.get("cmd")
        if cmd == "ping":
            rss, peak = memory_mb()
            return {"ok": True, "engineVersion": ENGINE_VERSION, "rssMb": rss, "peakMb": peak, "modelsDir": str(self._models_dir)}

        if cmd == "inspect_doc":
            path = str(req.get("filePath") or "")
            kind, doc = self._docs.open(path)
            stat = Path(path).stat()
            page_count = len(doc) if kind == "pdf" else len(doc.slides) if kind == "pptx" else 1
            return {"ok": True, "format": kind, "pageCount": page_count, "fileSizeBytes": stat.st_size, "mtimeMs": int(stat.st_mtime * 1000)}

        if cmd == "render_page":
            path = str(req.get("filePath") or "")
            page_num = int(req.get("page") or 1)
            max_side = min(MAX_RENDER_SIDE, max(320, int(req.get("maxSide") or MAX_RENDER_SIDE)))
            kind, doc = self._docs.open(path)
            img = self._render_single(kind, doc, page_num, max_side)
            try:
                buf = io.BytesIO()
                img.save(buf, format="PNG", compress_level=1)
                b64 = base64.b64encode(buf.getvalue()).decode("ascii")
                rss, peak = memory_mb()
                return {
                    "ok": True,
                    "page": page_num,
                    "mimeType": "image/png",
                    "width": img.width,
                    "height": img.height,
                    "imageBase64": b64,
                    "rssMb": rss,
                    "peakMb": peak,
                }
            finally:
                img.close()
                del img
                gc.collect()

        if cmd == "process_page":
            return self._process_page(req, cancel)

        raise ValueError(f"[DocHelper] Unknown command: {cmd}")

    def _render_single(self, kind: str, doc: Any, page_num: int, max_side: int) -> Image.Image:
        if kind == "pdf":
            if page_num < 1 or page_num > len(doc):
                raise ValueError(f"[DocHelper] Page {page_num} out of range (1..{len(doc)})")
            page = doc[page_num - 1]
            try:
                return _render_pdf_page(page, max_side)
            finally:
                page.close()
        if kind == "pptx":
            return doc.render_slide(page_num, max_width=max_side)
        with Image.open(doc) as im:
            im.load()
            rgb = _on_white(im.copy())
            if max(rgb.size) > max_side:
                scale = max_side / max(rgb.size)
                rgb = rgb.resize((max(1, int(rgb.width * scale)), max(1, int(rgb.height * scale))), Image.BILINEAR)
            return rgb

    def _process_page(self, req: dict[str, Any], cancel: threading.Event) -> dict[str, Any]:
        t0 = time.perf_counter()
        path = str(req.get("filePath") or "")
        page_num = int(req.get("page") or 1)
        neural_label = bool(req.get("neuralLabel", False))
        skip_labeller = bool(req.get("skipLabeller", False))
        kind, doc = self._docs.open(path)
        timings: dict[str, int] = {}

        native_lines: list[dict[str, Any]] = []
        ocr_lines: list[dict[str, Any]] = []
        image_boxes: list[dict[str, float]] = []
        tables: list[dict[str, Any]] = []
        neural_parts: list[dict[str, Any]] | None = None
        vector_paths = 0
        page_size = {"width": 0, "height": 0}
        mode = "digital-fast"

        try:
            if kind == "pdf":
                if page_num < 1 or page_num > len(doc):
                    raise ValueError(f"[DocHelper] Page {page_num} out of range (1..{len(doc)})")
                page = doc[page_num - 1]
                try:
                    ts = time.perf_counter()
                    native_lines, image_boxes, (pw, ph), vector_paths = _extract_pdf_structure(page)
                    page_size = {"width": round(pw), "height": round(ph)}
                    timings["nativeMs"] = round((time.perf_counter() - ts) * 1000)

                    if cancel.is_set():
                        return {"ok": False, "cancelled": True}

                    if native_lines and not image_boxes and not neural_label:
                        mode = "digital-fast"
                    elif native_lines and image_boxes:
                        mode = "digital-crop"
                        tr = time.perf_counter()
                        full_img = _render_pdf_page(page, MAX_DET_SIDE)
                        timings["renderMs"] = round((time.perf_counter() - tr) * 1000)
                        try:
                            to = time.perf_counter()
                            rw, rh = full_img.size
                            for ib in image_boxes:
                                if cancel.is_set():
                                    return {"ok": False, "cancelled": True}
                                px0 = max(0, int(ib["x"] * rw) - 4)
                                py0 = max(0, int(ib["y"] * rh) - 4)
                                px1 = min(rw, int((ib["x"] + ib["width"]) * rw) + 4)
                                py1 = min(rh, int((ib["y"] + ib["height"]) * rh) + 4)
                                if px1 - px0 < 16 or py1 - py0 < 16:
                                    continue
                                crop = full_img.crop((px0, py0, px1, py1))
                                try:
                                    for line in self._engine.read_image(crop, cancel):
                                        p = line["position"]
                                        ocr_lines.append({
                                            "text": line["text"],
                                            "position": {
                                                "x": round((px0 + p["x"] * crop.width) / rw, 5),
                                                "y": round((py0 + p["y"] * crop.height) / rh, 5),
                                                "width": round((p["width"] * crop.width) / rw, 5),
                                                "height": round((p["height"] * crop.height) / rh, 5),
                                            },
                                        })
                                finally:
                                    crop.close()
                            timings["ocrMs"] = round((time.perf_counter() - to) * 1000)
                            if neural_label and not cancel.is_set():
                                tl = time.perf_counter()
                                neural_parts = self._engine.label_image(full_img, cancel)
                                timings["labelMs"] = round((time.perf_counter() - tl) * 1000)
                        finally:
                            full_img.close()
                    else:
                        mode = "scan-neural"
                        tr = time.perf_counter()
                        img = _render_pdf_page(page, MAX_DET_SIDE)
                        timings["renderMs"] = round((time.perf_counter() - tr) * 1000)
                        try:
                            page_size = {"width": img.width, "height": img.height}
                            to = time.perf_counter()
                            ocr_lines = self._engine.read_image(img, cancel, known_lines=native_lines or None)
                            timings["ocrMs"] = round((time.perf_counter() - to) * 1000)
                            if not cancel.is_set() and not skip_labeller:
                                tl = time.perf_counter()
                                neural_parts = self._engine.label_image(img, cancel)
                                timings["labelMs"] = round((time.perf_counter() - tl) * 1000)
                        finally:
                            img.close()
                finally:
                    page.close()

            elif kind == "pptx":
                ts = time.perf_counter()
                slide = doc.read_slide(page_num)
                native_lines = slide["lines"]
                tables = slide["tables"]
                image_boxes = [im.box for im in slide["images"]]
                page_size = {"width": 1280, "height": max(240, int(round(1280 / slide["aspect"])))}
                timings["nativeMs"] = round((time.perf_counter() - ts) * 1000)
                to = time.perf_counter()
                for im_entry in slide["images"]:
                    if cancel.is_set():
                        return {"ok": False, "cancelled": True}
                    try:
                        with Image.open(io.BytesIO(im_entry.data)) as raw_im:
                            if raw_im.width * raw_im.height > MAX_IMAGE_PIXELS:
                                continue
                            rgb = _on_white(raw_im)
                            try:
                                ib = im_entry.box
                                for line in self._engine.read_image(rgb, cancel):
                                    p = line["position"]
                                    ocr_lines.append({
                                        "text": line["text"],
                                        "position": {
                                            "x": round(ib["x"] + p["x"] * ib["width"], 5),
                                            "y": round(ib["y"] + p["y"] * ib["height"], 5),
                                            "width": round(p["width"] * ib["width"], 5),
                                            "height": round(p["height"] * ib["height"], 5),
                                        },
                                    })
                            finally:
                                rgb.close()
                    except OSError:
                        continue
                timings["ocrMs"] = round((time.perf_counter() - to) * 1000)
                mode = "pptx-hybrid"

            else:
                if page_num != 1:
                    raise ValueError("[DocHelper] Single image document only has page 1")
                mode = "image-neural"
                img = self._render_single("image", doc, 1, MAX_DET_SIDE)
                try:
                    page_size = {"width": img.width, "height": img.height}
                    to = time.perf_counter()
                    ocr_lines = self._engine.read_image(img, cancel)
                    timings["ocrMs"] = round((time.perf_counter() - to) * 1000)
                    if not cancel.is_set() and not skip_labeller:
                        tl = time.perf_counter()
                        neural_parts = self._engine.label_image(img, cancel)
                        timings["labelMs"] = round((time.perf_counter() - tl) * 1000)
                finally:
                    img.close()

            if cancel.is_set():
                return {"ok": False, "cancelled": True}

            elements = build_elements(native_lines, ocr_lines, image_boxes, tables=tables, neural_parts=neural_parts)
            all_lines = sorted(native_lines + ocr_lines, key=lambda l: (round(l["position"]["y"], 2), l["position"]["x"]))
            raw_text = "\n".join(l["text"] for l in all_lines)
            has_diagram = (
                bool(image_boxes)
                or vector_paths > 25
                or any(e["type"] in ("diagram", "picture", "chart") for e in elements)
                or (mode in ("scan-neural", "image-neural") and len(raw_text) < 120)
            )
            timings["totalMs"] = round((time.perf_counter() - t0) * 1000)
            rss, peak = memory_mb()
            log(f"page={page_num} mode={mode} lines={len(all_lines)} elements={len(elements)} totalMs={timings['totalMs']} rssMb={rss}")
            return {
                "ok": True,
                "page": page_num,
                "format": kind,
                "size": page_size,
                "mode": mode,
                "lines": [{"text": l["text"], "position": l["position"]} for l in all_lines],
                "elements": elements,
                "rawText": raw_text,
                "hasDiagram": has_diagram,
                "vectorPathCount": vector_paths,
                "timingsMs": timings,
                "rssMb": rss,
                "peakMb": peak,
                "engineVersion": ENGINE_VERSION,
            }
        finally:
            gc.collect()

    def close(self) -> None:
        self._docs.close()


def _serve_stdio() -> int:
    service = DocHelperService()
    work_q: queue.Queue[tuple[dict[str, Any], threading.Event] | None] = queue.Queue()
    write_lock = threading.Lock()

    def emit(payload: dict[str, Any]) -> None:
        line = json.dumps(payload, separators=(",", ":"))
        with write_lock:
            sys.stdout.write(line + "\n")
            sys.stdout.flush()

    def worker() -> None:
        while True:
            item = work_q.get()
            if item is None:
                break
            req, cancel = item
            req_id = str(req.get("id") or "")
            try:
                if cancel.is_set():
                    emit({"id": req_id, "ok": False, "cancelled": True})
                else:
                    res = service.handle(req, cancel)
                    emit({"id": req_id, **res})
            except Exception as err:
                log(f"request failed id={req_id}: {type(err).__name__}: {err}")
                emit({"id": req_id, "ok": False, "error": str(err)})
            finally:
                service.finish_request(req_id)
                work_q.task_done()

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()
    log("ready on stdio")

    try:
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
            except json.JSONDecodeError as err:
                emit({"id": "", "ok": False, "error": f"Invalid JSON command: {err}"})
                continue
            cmd = req.get("cmd")
            req_id = str(req.get("id") or "")
            if cmd == "shutdown":
                emit({"id": req_id, "ok": True})
                break
            if cmd == "cancel":
                target = str(req.get("targetId") or "")
                cancelled = service.cancel_request(target)
                emit({"id": req_id, "ok": True, "cancelled": cancelled})
                continue
            cancel = service.register_request(req_id)
            work_q.put((req, cancel))
    finally:
        work_q.put(None)
        thread.join(timeout=2.0)
        service.close()
    return 0


if __name__ == "__main__":
    if "--prefetch" in sys.argv[1:]:
        models_dir = resolve_models_dir()
        log(f"document/OCR runtime ready (models: {models_dir})")
        raise SystemExit(0)
    raise SystemExit(_serve_stdio())
