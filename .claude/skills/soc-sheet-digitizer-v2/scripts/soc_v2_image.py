"""Image steps of soc-sheet-digitizer-v2 (needs Pillow).

Photo -> screen alignment -> template cells:

  * align: the four screen corners on the photo (picked on a coordinate grid)
    give a perspective transform onto the press's fixed screen canvas
    (calibration "screen" size). Rotation, tilt and keystone are removed;
    EXIF orientation is applied first.
  * calibration (assets/calibration/<press>/<pageId>.json): where each block
    and box of the template sits on that canvas. Measured once per page from a
    clear reference photo, checked with an overlay, then fixed: the same box
    is always read from the same place.
  * cells: every box of the page cut out of the aligned screen and laid out on
    labelled contact sheets, so each value is read next to its box ID; the
    region of each box is mapped back to the original photo for traceability.

Work images go to a work folder outside PMDSOC; nothing here writes next to
the photos.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont, ImageOps
except ImportError:  # pragma: no cover - reported by `doctor`
    Image = None  # type: ignore[assignment]

CAL_SCHEMA = "soc-calibration/1"


def need_pillow() -> None:
    if Image is None:
        raise SystemExit("this step needs Pillow: python -m pip install --user pillow")


# ---------------------------------------------------------------- geometry

def _solve(a: list, b: list) -> list:
    """Gaussian elimination with partial pivoting (8x8)."""
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(m[r][c]))
        if abs(m[p][c]) < 1e-12:
            raise ValueError("corners are degenerate (three in a line?)")
        m[c], m[p] = m[p], m[c]
        for r in range(n):
            if r != c:
                f = m[r][c] / m[c][c]
                for k in range(c, n + 1):
                    m[r][k] -= f * m[c][k]
    return [m[i][n] / m[i][i] for i in range(n)]


def homography(src: list, dst: list) -> list:
    """8 coefficients h so that dst = H(src) for 4 point pairs."""
    a, b = [], []
    for (x, y), (u, v) in zip(src, dst):
        a.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        a.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    return _solve(a, b)


def apply_h(h: list, x: float, y: float) -> tuple:
    d = h[6] * x + h[7] * y + 1
    return ((h[0] * x + h[1] * y + h[2]) / d, (h[3] * x + h[4] * y + h[5]) / d)


def parse_corners(s: str) -> list:
    v = [float(x) for x in s.replace(";", ",").split(",") if x.strip()]
    if len(v) != 8:
        raise SystemExit("--corners needs 8 numbers: TLx,TLy,TRx,TRy,BRx,BRy,BLx,BLy (photo pixels)")
    pts = [(v[0], v[1]), (v[2], v[3]), (v[4], v[5]), (v[6], v[7])]
    # sanity: convex, clockwise from top-left
    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    signs = [cross(pts[i], pts[(i + 1) % 4], pts[(i + 2) % 4]) for i in range(4)]
    if not (all(s > 0 for s in signs) or all(s < 0 for s in signs)):
        raise SystemExit("corners do not form a convex quadrilateral in the order TL, TR, BR, BL")
    return pts


def canvas_for(pts: list, width: int = 1200) -> tuple:
    """Canvas size from the corners' aspect (used when a press has no calibration yet)."""
    w = (math.dist(pts[0], pts[1]) + math.dist(pts[3], pts[2])) / 2
    h = (math.dist(pts[0], pts[3]) + math.dist(pts[1], pts[2])) / 2
    return width, int(round(width * h / w))


def open_photo(path):
    need_pillow()
    im = Image.open(path)
    im = ImageOps.exif_transpose(im)
    return im.convert("RGB")


def rectify(photo, pts: list, size: tuple):
    """Warp the screen quadrilateral of the photo onto a size[0] x size[1] canvas."""
    need_pillow()
    w, h = size
    dst = [(0, 0), (w, 0), (w, h), (0, h)]
    coeffs = homography(dst, pts)  # PIL maps output -> input
    return photo.transform((w, h), Image.PERSPECTIVE, coeffs, Image.BICUBIC)


def to_photo_region(pts: list, size: tuple, rect: list) -> list:
    """A canvas rectangle as the bounding box of its quadrilateral on the photo."""
    w, h = size
    hm = homography([(0, 0), (w, 0), (w, h), (0, h)], pts)
    x, y, rw, rh = rect
    q = [apply_h(hm, px, py) for px, py in ((x, y), (x + rw, y), (x + rw, y + rh), (x, y + rh))]
    xs, ys = [p[0] for p in q], [p[1] for p in q]
    return [round(min(xs), 1), round(min(ys), 1), round(max(xs) - min(xs), 1), round(max(ys) - min(ys), 1)]


# ---------------------------------------------------------------- calibration

def cal_path(cal_dir: Path, press: str, page_id: str) -> Path:
    return cal_dir / press / f"{page_id}.json"


def load_cal(cal_dir: Path, press: str, page_id: str):
    p = cal_path(cal_dir, press, page_id)
    if not p.exists():
        return None
    with open(p, encoding="utf-8-sig") as f:
        c = json.load(f)
    if c.get("schema") != CAL_SCHEMA:
        raise SystemExit(f"{p}: not a {CAL_SCHEMA} file")
    return c


def press_screen(cal_dir: Path, press: str):
    """The press's canvas size: the same for every page of the press."""
    d = cal_dir / press
    if d.is_dir():
        for f in sorted(d.glob("*.json")):
            with open(f, encoding="utf-8-sig") as fh:
                s = json.load(fh).get("screen")
            if s:
                return int(s["width"]), int(s["height"])
    return None


def _edges(n: int, given) -> list:
    if given:
        if len(given) != n + 1:
            raise SystemExit(f"edges need {n + 1} values (0 … 1), got {len(given)}")
        return [float(v) for v in given]
    return [i / n for i in range(n + 1)]


def box_rects(page: dict, cal: dict) -> dict:
    """box ID -> canvas rect [x, y, w, h] from the calibration (block grid or per-box)."""
    out = {}
    blocks = {int(b["block"]): b for b in cal.get("blocks", [])}
    for bi, blk in enumerate(page["blocks"]):
        cb = blocks.get(bi)
        grid = blk.get("grid") or []
        if cb and grid:
            x0, y0, bw, bh = cb["rect"]
            nr = len(grid)
            nc = max(len(r) for r in grid)
            re_ = _edges(nr, cb.get("rowEdges"))
            ce = _edges(nc, cb.get("colEdges"))
            for r, row in enumerate(grid):
                for c, cell in enumerate(row):
                    if not cell or "box" not in cell or cell["box"] == "(no ID)":
                        continue
                    c2 = c + 1
                    while c2 < len(row) and row[c2] and row[c2].get("span"):
                        c2 += 1
                    out[cell["box"]] = [
                        round(x0 + ce[c] * bw, 1), round(y0 + re_[r] * bh, 1),
                        round((ce[c2] - ce[c]) * bw, 1), round((re_[r + 1] - re_[r]) * bh, 1),
                    ]
    for k, v in (cal.get("cells") or {}).items():
        out[k] = [float(x) for x in v]
    return out


# ---------------------------------------------------------------- drawing

def _font(size: int):
    for name in ("DejaVuSans.ttf", "arial.ttf", "Arial.ttf", "segoeui.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def draw_grid(im, step: int = 50):
    """Coordinate grid (labels every 2 steps) to read positions off an image."""
    need_pillow()
    im = im.copy()
    d = ImageDraw.Draw(im)
    f = _font(max(10, step // 4))
    w, h = im.size
    for x in range(0, w, step):
        major = x % (step * 2) == 0
        d.line([(x, 0), (x, h)], fill=(255, 0, 255) if major else (0, 200, 255), width=1)
        if major:
            d.text((x + 2, 2), str(x), fill=(255, 0, 255), font=f)
    for y in range(0, h, step):
        major = y % (step * 2) == 0
        d.line([(0, y), (w, y)], fill=(255, 0, 255) if major else (0, 200, 255), width=1)
        if major:
            d.text((2, y + 2), str(y), fill=(255, 0, 255), font=f)
    return im


def draw_overlay(im, rects: dict, short: bool = True):
    need_pillow()
    im = im.copy()
    d = ImageDraw.Draw(im)
    f = _font(11)
    for k, (x, y, w, h) in rects.items():
        d.rectangle([x, y, x + w, y + h], outline=(255, 0, 0), width=2)
        lab = k.split(".", 1)[-1] if short else k
        d.text((x + 2, y + 1), lab, fill=(255, 0, 0), font=f)
    return im


def contact_sheets(im, rects: dict, order: list, scale: float = 2.0, cols: int = 4, rows: int = 6) -> list:
    """Labelled crops of each box (ID under the crop); a list of (image, [ids])."""
    need_pillow()
    f = _font(16)
    tiles = []
    for k in order:
        x, y, w, h = rects[k]
        pad = 3
        crop = im.crop((max(0, x - pad), max(0, y - pad), min(im.width, x + w + pad), min(im.height, y + h + pad)))
        crop = crop.resize((max(1, int(crop.width * scale)), max(1, int(crop.height * scale))), Image.LANCZOS)
        tiles.append((k, crop))
    if not tiles:
        return []
    tw = max(t.width for _, t in tiles) + 16
    th = max(t.height for _, t in tiles) + 34
    sheets = []
    per = cols * rows
    for s in range(0, len(tiles), per):
        part = tiles[s:s + per]
        n = len(part)
        sh = Image.new("RGB", (tw * min(cols, n), th * math.ceil(n / cols)), (255, 255, 255))
        d = ImageDraw.Draw(sh)
        for i, (k, t) in enumerate(part):
            cx, cy = (i % cols) * tw, (i // cols) * th
            sh.paste(t, (cx + 8, cy + 4))
            d.rectangle([cx + 7, cy + 3, cx + 8 + t.width, cy + 4 + t.height], outline=(200, 0, 0), width=1)
            d.text((cx + 8, cy + 8 + t.height), f"{s + i + 1}. {k}", fill=(0, 0, 0), font=f)
        sheets.append((sh, [k for k, _ in part]))
    return sheets
