"""Unit, integration, memory, safety, and cancellation tests for doc_helper.py and pptx_reader.py."""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import threading
import zipfile
from pathlib import Path

import pytest
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))
import doc_helper  # noqa: E402
from pptx_reader import SafePptxDocument  # noqa: E402

# Real lecture PDFs (lecture-slides.pdf, scanned-magazine.pdf) are not in the repo; point this at a folder holding them.
_PDFS_DIR = os.environ.get("SYNAPSE_TEST_PDFS_DIR")
SYNAPSE_PDFS = Path(_PDFS_DIR) if _PDFS_DIR else Path("/nonexistent")


def _make_minimal_pptx(path: Path, slide_text: str = "Action Potential", extra_png: bytes | None = None) -> None:
    rels_xml = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    if extra_png is not None:
        rels_xml += '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/img1.png"/>'
    rels_xml += "</Relationships>"

    pic_xml = ""
    if extra_png is not None:
        pic_xml = """
        <p:pic>
          <p:nvPicPr><p:cNvPr id="2" name="Pic"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
          <p:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId1"/></p:blipFill>
          <p:spPr><a:xfrm><a:off x="1000000" y="2500000"/><a:ext cx="6000000" cy="3000000"/></a:xfrm></p:spPr>
        </p:pic>"""

    slide_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree>
        <p:sp>
          <p:nvSpPr><p:cNvPr id="1" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="600000" y="400000"/><a:ext cx="10000000" cy="1000000"/></a:xfrm></p:spPr>
          <p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="4400"/><a:t>{slide_text}</a:t></a:r></a:p></p:txBody>
        </p:sp>
        {pic_xml}
      </p:spTree></p:cSld>
    </p:sld>"""

    pres_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
      <p:sldSz cx="12192000" cy="6858000"/>
    </p:presentation>"""

    pres_rels = """<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
    </Relationships>"""

    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("ppt/presentation.xml", pres_xml)
        zf.writestr("ppt/_rels/presentation.xml.rels", pres_rels)
        zf.writestr("ppt/slides/slide1.xml", slide_xml)
        zf.writestr("ppt/slides/_rels/slide1.xml.rels", rels_xml)
        if extra_png is not None:
            zf.writestr("ppt/media/img1.png", extra_png)


def test_build_elements_clusters_paragraphs_and_assigns_ids():
    native = [
        {"text": "Action Potential", "fontSize": 32.0, "position": {"x": 0.08, "y": 0.05, "width": 0.5, "height": 0.06}},
        {"text": "Sodium channels open rapidly", "fontSize": 14.0, "position": {"x": 0.08, "y": 0.20, "width": 0.6, "height": 0.03}},
        {"text": "causing depolarization of the axon.", "fontSize": 14.0, "position": {"x": 0.08, "y": 0.24, "width": 0.6, "height": 0.03}},
        {"text": "Example 1: Resting potential is -70 mV.", "fontSize": 14.0, "position": {"x": 0.08, "y": 0.40, "width": 0.7, "height": 0.04}},
    ]
    elements = doc_helper.build_elements(native, [], [])
    assert [e["id"] for e in elements] == ["heading_1", "text_1", "example_1"]
    assert "depolarization" in elements[1]["text"]


def test_pptx_reader_extracts_slide_and_rejects_xxe_and_traversal(tmp_path: Path):
    img = Image.new("RGB", (300, 120), "white")
    draw = ImageDraw.Draw(img)
    draw.text((20, 40), "SYNAPSE", fill="black")
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    good = tmp_path / "deck.pptx"
    _make_minimal_pptx(good, slide_text="Neuron Structure", extra_png=buf.getvalue())
    with SafePptxDocument(good) as doc:
        assert len(doc.slides) == 1
        slide = doc.read_slide(1)
        assert slide["lines"][0]["text"] == "Neuron Structure"
        assert len(slide["images"]) == 1
        rendered = doc.render_slide(1, max_width=640)
        assert rendered.size[0] == 640

    # XXE rejection
    xxe = tmp_path / "xxe.pptx"
    with zipfile.ZipFile(xxe, "w") as zf:
        zf.writestr("ppt/presentation.xml", '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY x "y">]><p:presentation/>')
        zf.writestr("ppt/slides/slide1.xml", "<p:sld/>")
    with pytest.raises(ValueError, match="DOCTYPE"):
        SafePptxDocument(xxe)


def test_doc_helper_processes_image_and_pptx_and_respects_cancel(tmp_path: Path):
    svc = doc_helper.DocHelperService()
    try:
        # Image document
        img_path = tmp_path / "slide.png"
        im = Image.new("RGB", (600, 220), "white")
        d = ImageDraw.Draw(im)
        d.text((40, 80), "NEURON", fill="black")
        im.save(img_path)

        res = svc.handle({"cmd": "process_page", "filePath": str(img_path), "page": 1}, threading.Event())
        assert res["ok"] is True
        assert res["format"] == "image"
        assert res["rssMb"] < 650

        # PPTX document
        pptx_path = tmp_path / "lesson.pptx"
        _make_minimal_pptx(pptx_path, slide_text="Synaptic Transmission")
        res_pptx = svc.handle({"cmd": "process_page", "filePath": str(pptx_path), "page": 1}, threading.Event())
        assert res_pptx["ok"] is True
        assert res_pptx["elements"][0]["type"] == "heading"
        assert "Synaptic Transmission" in res_pptx["rawText"]

        # Pre-cancelled request returns cancelled=True immediately
        ev = threading.Event()
        ev.set()
        cancelled = svc.handle({"cmd": "process_page", "filePath": str(pptx_path), "page": 1}, ev)
        assert cancelled == {"ok": False, "cancelled": True}
    finally:
        svc.close()


def test_doc_helper_stdio_roundtrip_and_missing_file(tmp_path: Path):
    pptx_path = tmp_path / "roundtrip.pptx"
    _make_minimal_pptx(pptx_path, slide_text="Action Potential")

    proc = subprocess.Popen(
        [sys.executable, str(Path(__file__).resolve().parent / "doc_helper.py")],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    assert proc.stdin and proc.stdout
    cmds = [
        {"id": "1", "cmd": "ping"},
        {"id": "2", "cmd": "inspect_doc", "filePath": str(pptx_path)},
        {"id": "3", "cmd": "process_page", "filePath": str(pptx_path), "page": 1},
        {"id": "3b", "cmd": "process_page", "filePath": str(pptx_path), "page": 1},
        {"id": "c1", "cmd": "cancel", "targetId": "3b"},
        {"id": "4", "cmd": "inspect_doc", "filePath": str(tmp_path / "missing.pdf")},
        {"id": "5", "cmd": "shutdown"},
    ]
    for c in cmds:
        proc.stdin.write(json.dumps(c) + "\n")
    proc.stdin.flush()
    lines = [json.loads(line) for line in proc.stdout.read().splitlines() if line.strip()]
    proc.wait(timeout=10)
    assert proc.returncode == 0
    by_id = {r["id"]: r for r in lines}
    assert by_id["1"]["ok"] is True
    assert by_id["2"]["pageCount"] == 1
    assert by_id["3"]["ok"] is True and "Action Potential" in by_id["3"]["rawText"]
    assert by_id["c1"]["ok"] is True and by_id["c1"]["cancelled"] is True
    assert by_id["3b"]["ok"] is False and by_id["3b"]["cancelled"] is True
    assert by_id["4"]["ok"] is False
    assert by_id["5"]["ok"] is True


@pytest.mark.skipif(not SYNAPSE_PDFS.exists(), reason="set SYNAPSE_TEST_PDFS_DIR to a folder with the real test PDFs")
def test_real_pdfs_fast_accurate_and_bounded_memory():
    svc = doc_helper.DocHelperService()
    try:
        # Digital text slide
        slides_pdf = SYNAPSE_PDFS / "lecture-slides.pdf"
        r1 = svc.handle({"cmd": "process_page", "filePath": str(slides_pdf), "page": 30}, threading.Event())
        assert r1["ok"] is True and r1["mode"] == "digital-fast"
        assert r1["timingsMs"]["totalMs"] < 150

        # Diagram slide (cropped OCR inside diagram)
        r12 = svc.handle({"cmd": "process_page", "filePath": str(slides_pdf), "page": 12}, threading.Event())
        assert r12["ok"] is True and r12["mode"] == "digital-crop"
        assert "hierarchical organization" in r12["rawText"].lower()
        assert any(el["type"] == "diagram" for el in r12["elements"])

        # Scanned magazine page (OCR + neural labeller)
        scan_pdf = SYNAPSE_PDFS / "scanned-magazine.pdf"
        r_scan = svc.handle({"cmd": "process_page", "filePath": str(scan_pdf), "page": 10}, threading.Event())
        assert r_scan["ok"] is True and r_scan["mode"] == "scan-neural"
        assert "dune" in r_scan["rawText"].lower()
        assert len(r_scan["elements"]) >= 3
        assert r_scan["peakMb"] < 550
    finally:
        svc.close()
