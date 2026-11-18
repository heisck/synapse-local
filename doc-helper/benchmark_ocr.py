"""Reproducible benchmark: Synapse baseline (reader.py) vs Synapse Local DocHelperService.

Runs each engine in its own fresh subprocess so VmRSS / ru_maxrss measurements are isolated.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path

SYNAPSE = Path("/home/heisck/heisck codes/synapse")
PDFS = SYNAPSE / "lab" / "upload-test" / "inputs"
PICKS = [
    ("lecture-slides.pdf", [1, 5, 12, 30]),
    ("research-paper.pdf", [1, 2, 5]),
    ("scanned-magazine.pdf", [1, 10]),
]


def _run_subprocess(code: str) -> dict:
    proc = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    return json.loads(proc.stdout.strip().splitlines()[-1])


def main() -> int:
    if not PDFS.exists():
        print(f"Benchmark PDFs not found at {PDFS}", file=sys.stderr)
        return 1

    baseline_code = f"""
import json, re, resource, sys, time, pypdfium2 as pdfium
from pathlib import Path
sys.path.insert(0, {str(SYNAPSE / 'infra' / 'services' / 'reader')!r})
import reader
tiny = Path({str(SYNAPSE / 'public' / 'helpers' / 'reader-ppocrv6-tiny')!r})
lab = Path({str(SYNAPSE / 'public' / 'helpers' / 'labeller-plusl-w8' / 'model.onnx')!r})
ocr, labeller = reader.load(tiny, lab, gpu=False, batch=6)
results = []
for fname, pages in {PICKS!r}:
    doc = pdfium.PdfDocument(str(Path({str(PDFS)!r}) / fname))
    for pno in pages:
        page = doc[pno - 1]
        tp = page.get_textpage()
        truth = [w for w in re.sub(r"[^a-z0-9 ]", " ", tp.get_text_bounded().lower()).split() if len(w) >= 3]
        tp.close()
        t0 = time.perf_counter()
        img_r, img_l = reader.draw_for_reading(page), reader.draw_for_labelling(page)
        lines, parts = ocr.read(img_r), reader.label(labeller, img_l)
        ms = round((time.perf_counter() - t0) * 1000)
        got = re.sub(r"[^a-z0-9]", "", " ".join(l["text"] for l in lines).lower())
        acc = round(100.0 * sum(w in got for w in truth) / len(truth), 1) if truth else None
        results.append({{"doc": fname, "page": pno, "ms": ms, "lines": len(lines), "parts": len(parts), "acc": acc}})
        page.close()
    doc.close()
peak = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 1)
print(json.dumps({{"engine": "synapse-baseline", "peakMb": peak, "pages": results}}))
"""

    new_code = f"""
import json, re, sys, threading, pypdfium2 as pdfium
from pathlib import Path
sys.path.insert(0, {str(Path(__file__).resolve().parent)!r})
from doc_helper import DocHelperService
svc = DocHelperService()
results = []
for fname, pages in {PICKS!r}:
    fpath = Path({str(PDFS)!r}) / fname
    doc = pdfium.PdfDocument(str(fpath))
    for pno in pages:
        page = doc[pno - 1]
        tp = page.get_textpage()
        truth = [w for w in re.sub(r"[^a-z0-9 ]", " ", tp.get_text_bounded().lower()).split() if len(w) >= 3]
        tp.close()
        page.close()
        res = svc.handle({{"cmd": "process_page", "filePath": str(fpath), "page": pno}}, threading.Event())
        got = re.sub(r"[^a-z0-9]", "", res["rawText"].lower())
        acc = round(100.0 * sum(w in got for w in truth) / len(truth), 1) if truth else None
        results.append({{"doc": fname, "page": pno, "ms": res["timingsMs"]["totalMs"], "mode": res["mode"],
                         "lines": len(res["lines"]), "elements": len(res["elements"]), "acc": acc, "rssMb": res["rssMb"]}})
    doc.close()
peak = results[-1]["rssMb"]
import resource
peak = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 1)
svc.close()
print(json.dumps({{"engine": "synapse-local-v1", "peakMb": peak, "pages": results}}))
"""

    base = _run_subprocess(baseline_code)
    curr = _run_subprocess(new_code)

    print(f"\n{'Page':26s} | {'Base ms':>8s} | {'New ms':>8s} | {'Speedup':>7s} | {'Base acc':>8s} | {'New acc':>8s} | {'Mode'}")
    print("-" * 92)
    for b, n in zip(base["pages"], curr["pages"]):
        speedup = b["ms"] / max(1, n["ms"])
        b_acc = f"{b['acc']}%" if b["acc"] is not None else "n/a"
        n_acc = f"{n['acc']}%" if n["acc"] is not None else "n/a"
        print(f"{b['doc']} p{b['page']:02d} | {b['ms']:8d} | {n['ms']:8d} | {speedup:6.1f}x | {b_acc:>8s} | {n_acc:>8s} | {n['mode']}")

    base_total = sum(p["ms"] for p in base["pages"])
    new_total = sum(p["ms"] for p in curr["pages"])
    print("-" * 92)
    print(f"Total 9 pages: baseline={base_total} ms, new={new_total} ms ({base_total / max(1, new_total):.1f}x faster)")
    print(f"Peak RSS:      baseline={base['peakMb']} MB, new={curr['peakMb']} MB ({base['peakMb'] / max(1, curr['peakMb']):.1f}x lower RAM)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
