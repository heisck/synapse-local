"""Safe, page-by-page PowerPoint (.pptx) extractor without LibreOffice or whole-file expansion.

Archive limits match Synapse's safeArchive.ts: refuses zip bombs, duplicate entries,
external relationships, path traversal, and XML DOCTYPE/ENTITY declarations.
"""

from __future__ import annotations

import io
import posixpath
import re
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

from PIL import Image, ImageDraw, ImageFont

NS = {
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}
REL_TAG = "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship"
MAX_ENTRIES = 4000
MAX_ENTRY_BYTES = 32 * 1024 * 1024
MAX_EXPANDED_BYTES = 80 * 1024 * 1024
MAX_COMPRESSION_RATIO = 300
MAX_IMAGE_PIXELS = 40_000_000
DEFAULT_SLIDE_CX = 12_192_000  # 13.333 in (16:9) in EMU
DEFAULT_SLIDE_CY = 6_858_000   # 7.5 in in EMU


@dataclass(frozen=True)
class EmbeddedImage:
    box: dict[str, float]
    data: bytes


class SafePptxDocument:
    """Opens a local .pptx archive safely and reads only the requested slide."""

    def __init__(self, path: Path) -> None:
        try:
            self._archive = zipfile.ZipFile(path, "r")
        except (OSError, zipfile.BadZipFile) as err:
            raise ValueError(f"[PptxReader] Cannot open PowerPoint file: {err}") from err

        try:
            entries = [e for e in self._archive.infolist() if not e.is_dir()]
            if len(entries) > MAX_ENTRIES or len({e.filename for e in entries}) != len(entries):
                raise ValueError("[PptxReader] Too many or duplicate archive entries")
            expanded = 0
            compressed = 0
            for entry in entries:
                expanded += entry.file_size
                compressed += entry.compress_size
                if entry.file_size > MAX_ENTRY_BYTES or (
                    entry.file_size > 1024 * 1024
                    and entry.file_size / max(1, entry.compress_size) > MAX_COMPRESSION_RATIO
                ):
                    raise ValueError("[PptxReader] Archive entry exceeds expansion limit")
            if expanded > MAX_EXPANDED_BYTES or (
                expanded > 1024 * 1024 and expanded / max(1, compressed) > MAX_COMPRESSION_RATIO
            ):
                raise ValueError("[PptxReader] Archive exceeds total expansion limit")

            presentation = self._xml("ppt/presentation.xml")
            relations = self._relationships("ppt/presentation.xml")
            numeric = sorted(
                (n for n in self._archive.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
                key=lambda n: int(re.search(r"slide(\d+)", n).group(1)),  # type: ignore[union-attr]
            )
            ordered = [
                relations.get(el.get(f"{{{NS['r']}}}id", ""))
                for el in presentation.findall("p:sldIdLst/p:sldId", NS)
            ]
            if any(name not in numeric for name in ordered):
                raise ValueError("[PptxReader] Presentation references missing or external slide")
            self.slides: list[str] = list(dict.fromkeys([*(n for n in ordered if n), *numeric]))
            if not self.slides:
                raise ValueError("[PptxReader] Presentation contains no readable slides")

            sld_sz = presentation.find("p:sldSz", NS)
            self.slide_cx = _pos_int(sld_sz.get("cx") if sld_sz is not None else None, DEFAULT_SLIDE_CX)
            self.slide_cy = _pos_int(sld_sz.get("cy") if sld_sz is not None else None, DEFAULT_SLIDE_CY)
        except Exception:
            self.close()
            raise

    def close(self) -> None:
        self._archive.close()

    def __enter__(self) -> SafePptxDocument:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def _read_entry(self, name: str, max_bytes: int = MAX_ENTRY_BYTES) -> bytes:
        limit = min(MAX_ENTRY_BYTES, max(1, max_bytes))
        try:
            with self._archive.open(name) as src:
                data = src.read(limit + 1)
        except (KeyError, zipfile.BadZipFile) as err:
            raise ValueError(f"[PptxReader] Missing or corrupt archive part: {name}") from err
        if len(data) > limit:
            raise ValueError("[PptxReader] Archive entry exceeds read limit")
        return data

    def _xml(self, name: str) -> ET.Element:
        data = self._read_entry(name)
        if re.search(rb"<!\s*(?:DOCTYPE|ENTITY)\b", data.replace(b"\x00", b""), re.I):
            raise ValueError("[PptxReader] XML DOCTYPE/ENTITY declarations are forbidden")
        try:
            return ET.fromstring(data)
        except ET.ParseError as err:
            raise ValueError(f"[PptxReader] Malformed XML in {name}") from err

    def _relationships(self, source: str) -> dict[str, str]:
        folder, filename = posixpath.split(source)
        rel_path = f"{folder}/_rels/{filename}.rels"
        if rel_path not in self._archive.namelist():
            return {}
        out: dict[str, str] = {}
        for rel in self._xml(rel_path).iter(REL_TAG):
            rid = rel.get("Id")
            target = rel.get("Target", "")
            if not rid or rel.get("TargetMode") == "External" or not target or re.search(r"[:\\?#]", target):
                continue
            resolved = posixpath.normpath(
                target.lstrip("/") if target.startswith("/") else posixpath.join(folder, target)
            )
            if resolved.startswith("../") or resolved == "..":
                continue
            out[rid] = resolved
        return out

    def _norm_xfrm(self, el: ET.Element | None) -> dict[str, float] | None:
        if el is None:
            return None
        off = el.find("a:off", NS)
        ext = el.find("a:ext", NS)
        if off is None or ext is None:
            return None
        try:
            x = int(off.get("x", "0")) / self.slide_cx
            y = int(off.get("y", "0")) / self.slide_cy
            w = int(ext.get("cx", "0")) / self.slide_cx
            h = int(ext.get("cy", "0")) / self.slide_cy
        except ValueError:
            return None
        x0, y0 = max(0.0, min(1.0, x)), max(0.0, min(1.0, y))
        x1, y1 = max(0.0, min(1.0, x + w)), max(0.0, min(1.0, y + h))
        if x1 <= x0 or y1 <= y0:
            return None
        return {"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0}

    def read_slide(self, page: int) -> dict[str, Any]:
        """Extracts lines, tables, and embedded images for 1-based `page`."""
        if page < 1 or page > len(self.slides):
            raise ValueError(f"[PptxReader] Page {page} out of range (1..{len(self.slides)})")
        slide_path = self.slides[page - 1]
        root = self._xml(slide_path)
        rels = self._relationships(slide_path)

        lines: list[dict[str, Any]] = []
        tables: list[dict[str, Any]] = []
        images: list[EmbeddedImage] = []

        for sp in root.findall(".//p:spTree/p:sp", NS):
            box = self._norm_xfrm(sp.find("p:spPr/a:xfrm", NS))
            nv = sp.find("p:nvSpPr/p:nvPr/p:ph", NS)
            ph_type = nv.get("type", "") if nv is not None else ""
            tx = sp.find("p:txBody", NS)
            if tx is None or box is None:
                continue
            paras = tx.findall("a:p", NS)
            n_paras = max(1, len(paras))
            for idx, para in enumerate(paras):
                text_parts: list[str] = []
                max_sz = 0.0
                for run in para.findall(".//a:r", NS):
                    t_el = run.find("a:t", NS)
                    if t_el is not None and t_el.text:
                        text_parts.append(t_el.text)
                    r_pr = run.find("a:rPr", NS)
                    if r_pr is not None and r_pr.get("sz"):
                        try:
                            max_sz = max(max_sz, int(r_pr.get("sz", "0")) / 100.0)
                        except ValueError:
                            pass
                text = re.sub(r"\s+", " ", "".join(text_parts)).strip()
                if not text:
                    continue
                if max_sz <= 0:
                    max_sz = 28.0 if ph_type in ("title", "ctrTitle") else 18.0
                slice_h = box["height"] / n_paras
                lines.append({
                    "text": text,
                    "fontSize": round(max_sz, 1),
                    "isTitle": ph_type in ("title", "ctrTitle"),
                    "position": {
                        "x": box["x"],
                        "y": min(1.0, box["y"] + idx * slice_h),
                        "width": box["width"],
                        "height": max(0.01, min(slice_h, 1.0 - (box["y"] + idx * slice_h))),
                    },
                })

        for gf in root.findall(".//p:spTree/p:graphicFrame", NS):
            box = self._norm_xfrm(gf.find("p:xfrm", NS))
            tbl = gf.find(".//a:tbl", NS)
            if box is None or tbl is None:
                continue
            row_texts: list[str] = []
            for tr in tbl.findall("a:tr", NS):
                cells = [
                    " ".join(t.text.strip() for t in tc.findall(".//a:t", NS) if t.text and t.text.strip())
                    for tc in tr.findall("a:tc", NS)
                ]
                if any(cells):
                    row_texts.append(" | ".join(cells))
            if row_texts:
                tables.append({"box": box, "text": "\n".join(row_texts)})

        slide_media_bytes = 0
        for pic in root.findall(".//p:spTree/p:pic", NS):
            box = self._norm_xfrm(pic.find("p:spPr/a:xfrm", NS))
            blip = pic.find("p:blipFill/a:blip", NS)
            rid = blip.get(f"{{{NS['r']}}}embed") if blip is not None else None
            target = rels.get(rid or "")
            if box is None or not target or target not in self._archive.namelist():
                continue
            remaining = MAX_EXPANDED_BYTES - slide_media_bytes
            if remaining <= 0:
                raise ValueError("[PptxReader] Slide media exceeds total memory budget")
            data = self._read_entry(target, max_bytes=remaining)
            slide_media_bytes += len(data)
            images.append(EmbeddedImage(box=box, data=data))

        return {"lines": lines, "tables": tables, "images": images, "aspect": self.slide_cx / max(1, self.slide_cy)}

    def render_slide(self, page: int, max_width: int = 1280) -> Image.Image:
        """Renders a clean visual slide preview from native shapes, tables, and embedded pictures."""
        slide = self.read_slide(page)
        aspect = slide["aspect"]
        width = max(320, min(1600, max_width))
        height = max(240, int(round(width / aspect)))
        canvas = Image.new("RGB", (width, height), (255, 255, 255))
        draw = ImageDraw.Draw(canvas)

        for img_entry in slide["images"]:
            try:
                with Image.open(io.BytesIO(img_entry.data)) as im:
                    if im.width * im.height > MAX_IMAGE_PIXELS:
                        continue
                    x0 = int(img_entry.box["x"] * width)
                    y0 = int(img_entry.box["y"] * height)
                    bw = max(1, int(img_entry.box["width"] * width))
                    bh = max(1, int(img_entry.box["height"] * height))
                    rgb = im.convert("RGB").resize((bw, bh), Image.BILINEAR)
                    canvas.paste(rgb, (x0, y0))
            except OSError:
                continue

        for tbl in slide["tables"]:
            b = tbl["box"]
            x0, y0 = int(b["x"] * width), int(b["y"] * height)
            x1, y1 = int((b["x"] + b["width"]) * width), int((b["y"] + b["height"]) * height)
            draw.rectangle([x0, y0, x1, y1], outline=(100, 116, 139), width=2)
            draw.text((x0 + 8, y0 + 8), tbl["text"][:400], fill=(15, 23, 42), font=ImageFont.load_default(size=14))

        for line in slide["lines"]:
            p = line["position"]
            x0, y0 = int(p["x"] * width), int(p["y"] * height)
            px_size = max(12, min(40, int(line.get("fontSize", 18) * (width / 960.0))))
            font = ImageFont.load_default(size=px_size)
            color = (15, 23, 42) if line.get("isTitle") else (30, 41, 59)
            draw.text((x0, y0), line["text"], fill=color, font=font)

        return canvas


def _pos_int(raw: str | None, fallback: int) -> int:
    if raw is None:
        return fallback
    try:
        v = int(raw)
        return v if v > 0 else fallback
    except ValueError:
        return fallback
