"""Optional offline layout recovery, isolated from website builds."""

import json
from download import atomic


def page_text(page):
    width, height = page.rect.width, page.rect.height
    blocks = [
        b
        for b in page.get_text("blocks")
        if b[6] == 0 and b[0] > width * 0.055 and b[1] > height * 0.035 and b[1] < height * 0.95
    ]
    # Keep spanning headings above both columns. If there are interleaved spanning
    # blocks, retain original PDF order rather than mixing columns line by line.
    left = [b for b in blocks if b[2] < width * 0.515]
    right = [b for b in blocks if b[0] > width * 0.485 and b not in left]
    wide = [b for b in blocks if b not in left and b not in right]
    if left and right and max((b[3] for b in wide), default=0) <= min(b[1] for b in left + right) + 3:
        blocks = wide + sorted(left, key=lambda b: b[1]) + sorted(right, key=lambda b: b[1])
    return "\n".join(b[4].strip() for b in blocks)


def parse(buf, folder, sha):
    import pymupdf

    cache = folder / "layout"
    cache.mkdir(exist_ok=True)
    file = cache / (sha + "-" + pymupdf.__version__ + "-1.json")
    if file.exists():
        return json.loads(file.read_bytes())
    pymupdf.TOOLS.mupdf_display_errors(False)
    pymupdf.TOOLS.mupdf_display_warnings(False)
    with pymupdf.open(stream=buf, filetype="pdf") as doc:
        pages = [page_text(page) for page in doc]
    atomic(file, json.dumps(pages).encode())
    return pages
