#!/usr/bin/env python3
"""Build "digital twins" from still images.

For each entry in twins_config.json this writes, under web/twins/<id>/:
  background.png   the full image with every object removed (inpainted plate)
  <object>.png     RGBA cutout, cropped to the object's tight bounding box
  twin.json        sizes, object offsets, pivots  (what the front end loads)
and web/twins/index.json listing all twins.

Segmentation = SAM2 prompted with each object's box (and optional fg/bg
"points" in twins_config.json), then cleanup. Per-object "method": "grabcut"
forces the old OpenCV GrabCut; --grabcut does it for everything. The weights
live in tools/checkpoints/ (gitignored). Stretch goal 2 (click-to-segment)
reuses sam2_mask() with a user click as the point prompt.

Background plates use LaMa (via simple-lama-inpainting) and fall back to
cv2.inpaint (Telea) if LaMa is unavailable or --telea is passed.

Usage:  .venv/bin/python tools/segment.py [--telea] [--grabcut] [twin_id ...]
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
IMAGES = ROOT / "Images"
OUT = ROOT / "web" / "twins"
CONFIG = Path(__file__).resolve().parent / "twins_config.json"


CKPT = Path(__file__).resolve().parent / "checkpoints" / "sam2.1_hiera_small.pt"
SAM_CFG = "configs/sam2.1/sam2.1_hiera_s.yaml"
_SAM = {"pred": None, "key": None}


def grabcut_mask(img, rect, iters=8):
    h, w = img.shape[:2]
    x0, y0, x1, y1 = rect
    x0, y0 = max(0, x0), max(0, y0)
    x1, y1 = min(w, x1), min(h, y1)
    mask = np.zeros((h, w), np.uint8)
    bgd = np.zeros((1, 65), np.float64)
    fgd = np.zeros((1, 65), np.float64)
    cv2.grabCut(img, mask, (x0, y0, x1 - x0, y1 - y0), bgd, fgd, iters, cv2.GC_INIT_WITH_RECT)
    return np.where((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)


def sam2_mask(img, o, image_key):
    """SAM2 image predictor prompted with the object's box (+ optional fg/bg click points)."""
    if _SAM["pred"] is None:
        import torch
        from sam2.build_sam import build_sam2
        from sam2.sam2_image_predictor import SAM2ImagePredictor
        _SAM["pred"] = SAM2ImagePredictor(build_sam2(SAM_CFG, str(CKPT), device="cpu"))
    pred = _SAM["pred"]
    if _SAM["key"] != image_key:  # embed each image once, reuse for all its objects
        pred.set_image(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
        _SAM["key"] = image_key
    pts = o.get("points") or []
    kw = {}
    if pts:
        kw["point_coords"] = np.array([[p[0], p[1]] for p in pts], np.float32)
        kw["point_labels"] = np.array([p[2] for p in pts], np.int32)
    masks, scores, _ = pred.predict(box=np.array(o["rect"], np.float32), multimask_output=False, **kw)
    return (masks[0] > 0).astype(np.uint8) * 255


def segment_object(img, o, image_key, method="sam2"):
    """Return a uint8 0/255 mask for object config `o`. method: sam2 | grabcut."""
    m = None
    if o.get("method", method) == "sam2":
        try:
            m = sam2_mask(img, o, image_key)
        except Exception as e:  # noqa: BLE001
            print(f"  SAM2 unavailable ({e!r}); falling back to GrabCut")
    if m is None:
        m = grabcut_mask(img, o["rect"])

    # keep the largest blob, fill holes, smooth the edge
    n, labels, stats, _ = cv2.connectedComponentsWithStats(m, 8)
    if n > 1:
        biggest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        m = np.where(labels == biggest, 255, 0).astype(np.uint8)
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    filled = np.zeros_like(m)
    cv2.drawContours(filled, cnts, -1, 255, cv2.FILLED)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    filled = cv2.morphologyEx(filled, cv2.MORPH_OPEN, k)
    if o.get("convex", False):  # rigid convex objects (dice, fruit): dark pips/specks must not punch holes
        cnts, _ = cv2.findContours(filled, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        pts = np.vstack(cnts)
        filled = np.zeros_like(filled)
        cv2.fillConvexPoly(filled, cv2.convexHull(pts), 255)
    return filled


_LAMA = None


def inpaint(img, mask, use_lama=True):
    """Fill `mask` (255 = remove) in BGR `img`. LaMa first, Telea as fallback."""
    global _LAMA
    h, w = img.shape[:2]
    if use_lama:
        try:
            if _LAMA is None:
                import torch
                from simple_lama_inpainting import SimpleLama
                _LAMA = SimpleLama(device=torch.device("cpu"))  # first run downloads big-lama.pt
            out = _LAMA(Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB)), Image.fromarray(mask))
            return cv2.cvtColor(np.array(out), cv2.COLOR_RGB2BGR)[:h, :w]
        except Exception as e:  # noqa: BLE001
            print(f"  LaMa unavailable ({e!r}); falling back to Telea")
    return cv2.inpaint(img, mask, 6, cv2.INPAINT_TELEA)


def make_twin(cfg, use_lama=True, method="sam2"):
    src = IMAGES / cfg["image"]
    img = cv2.imread(str(src), cv2.IMREAD_COLOR)
    if img is None:
        raise SystemExit(f"cannot read {src}")
    h, w = img.shape[:2]
    out = OUT / cfg["id"]
    out.mkdir(parents=True, exist_ok=True)

    union = np.zeros((h, w), np.uint8)
    objects = []
    for o in cfg["objects"]:
        m = segment_object(img, o, cfg["id"], method)
        ys, xs = np.where(m > 0)
        if len(xs) == 0:
            raise SystemExit(f"{cfg['id']}/{o['id']}: empty mask - adjust rect")
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        # soft 1px edge alpha so the cutout composites cleanly
        alpha = cv2.GaussianBlur(m, (3, 3), 0)
        rgba = np.dstack([img, alpha])[y0:y1, x0:x1]
        cv2.imwrite(str(out / f"{o['id']}.png"), rgba)
        g = int(o.get("grow", 15)) | 1  # extra removal radius (drop shadows, halos)
        union = cv2.bitwise_or(union, cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (g, g))))
        objects.append({
            "id": o["id"], "src": f"{o['id']}.png",
            "x": int(x0), "y": int(y0), "w": int(x1 - x0), "h": int(y1 - y0),
            "pivot": o["pivot"], "kind": o.get("kind", "rigid"),
        })

    # clean background plate: grow mask a little so halo pixels are replaced too
    plate = inpaint(img, union, use_lama)
    cv2.imwrite(str(out / "background.png"), plate)

    twin = {"id": cfg["id"], "title": cfg["title"], "size": [w, h],
            "background": "background.png", "objects": objects}
    (out / "twin.json").write_text(json.dumps(twin, indent=2))
    print(f"  {cfg['id']}: {len(objects)} object(s), {w}x{h}")
    return {"id": cfg["id"], "title": cfg["title"]}


def main():
    args = sys.argv[1:]
    use_lama = "--telea" not in args
    method = "grabcut" if "--grabcut" in args or not CKPT.exists() else "sam2"
    wanted = {a for a in args if not a.startswith("--")}
    cfgs = json.loads(CONFIG.read_text())["twins"]
    index = []
    for c in cfgs:
        if wanted and c["id"] not in wanted:
            index.append({"id": c["id"], "title": c["title"]})
            continue
        index.append(make_twin(c, use_lama, method))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "index.json").write_text(json.dumps(index, indent=2))


if __name__ == "__main__":
    main()
