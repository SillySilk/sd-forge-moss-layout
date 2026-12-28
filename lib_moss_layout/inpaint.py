"""Cuts a layout prompt down to the boxes under an inpaint mask. No Forge imports.

Coordinates: "picture" is the picture being inpainted, which must have the layout's size and
framing (the prompt does not record the canvas size). A region is (x1, y1, x2, y2) in picture pixels.
"""

import json
import math
import re
from dataclasses import dataclass, field

MASK_SHARE = 0.2  # a box counts when it holds this much of the painted area,
BOX_SHARE = 0.5  # or when this much of the box is painted

_NET_RE = re.compile(r"<\w+:[^>]+>")
_ESCAPED_PAREN_RE = re.compile(r"(?<!\\)((?:\\\\)*)\\([()])")
_OPEN, _CLOSE = "\ue000", "\ue001"  # stand in for \( and \), which JSON does not allow


@dataclass
class Result:
    prompt: str
    status: str  # "reduced", "no_box" (nothing under the mask) or "not_layout"; the prompt is unchanged in the last two
    used: list[int] = field(default_factory=list)  # indices of the kept boxes


def _parse(prompt: str):
    """(layout, text before it, text after it), or None when the prompt is not a layout with boxes."""
    text = _ESCAPED_PAREN_RE.sub(lambda m: m.group(1) + (_OPEN if m.group(2) == "(" else _CLOSE), prompt)
    start = text.find("{")
    if start < 0:
        return None
    try:
        root, end = json.JSONDecoder().raw_decode(text, start)
    except ValueError:
        return None
    if not isinstance(root, dict) or not isinstance(root.get("summary"), dict) or not isinstance(root["summary"].get("caption"), str):
        return None
    items = root.get("items")
    if not isinstance(items, list) or not items:
        return None
    for it in items:
        if not isinstance(it, dict) or not isinstance(it.get("caption"), str):
            return None
        box = it.get("bbox")
        if not isinstance(box, list) or len(box) != 4 or not all(type(v) in (int, float) for v in box):
            return None
    return root, text[:start], text[end:]


def _pick(boxes, mask) -> list[int]:
    """Which boxes (x1, y1, x2, y2) count as painted."""
    h, w = mask.shape
    painted = int(mask.sum())
    if not painted:
        return []
    kept, best, best_hits = [], None, 0
    for i, (x1, y1, x2, y2) in enumerate(boxes):
        x1, x2 = (min(max(round(v), 0), w) for v in (x1, x2))
        y1, y2 = (min(max(round(v), 0), h) for v in (y1, y2))
        area = (x2 - x1) * (y2 - y1)
        if x2 <= x1 or y2 <= y1:
            continue
        hits = int(mask[y1:y2, x1:x2].sum())
        if hits > best_hits:
            best, best_hits = i, hits
        if hits and (hits >= MASK_SHARE * painted or hits >= BOX_SHARE * area):
            kept.append(i)
    return kept or ([best] if best is not None else [])


def visible_region(picture_size, out_size, resize_mode: int, crop_region):
    """The part of the picture the generated canvas shows, following Forge's resize modes."""
    if crop_region is not None:  # Only masked
        return tuple(crop_region)
    w, h = picture_size
    if resize_mode not in (1, 2):
        return 0, 0, w, h
    pick = min if resize_mode == 1 else max  # crop shows less than the picture, fill shows more
    scale = pick(w / out_size[0], h / out_size[1])
    rw, rh = out_size[0] * scale, out_size[1] * scale
    return (w - rw) / 2, (h - rh) / 2, (w + rw) / 2, (h + rh) / 2


def _to_canvas(box, region, out_size):
    """A picture box as MOSS's centred [y1, x1, y2, x2] on the generated canvas; None when outside it."""
    rx1, ry1, rx2, ry2 = region
    w, h = out_size
    sx, sy = w / (rx2 - rx1), h / (ry2 - ry1)
    x1, y1, x2, y2 = (round(v, 6) for v in ((box[0] - rx1) * sx, (box[1] - ry1) * sy, (box[2] - rx1) * sx, (box[3] - ry1) * sy))
    x1, y1, x2, y2 = max(math.floor(x1), 0), max(math.floor(y1), 0), min(math.ceil(x2), w), min(math.ceil(y2), h)
    if x1 >= x2 or y1 >= y2:
        return None
    return [y1 - h // 2, x1 - w // 2, y2 - h // 2, x2 - w // 2]


def _kept_triggers(caption: str, triggers) -> str:
    """The LoRA trigger words the main caption holds, in the caption's order, ready to go before the box captions.

    A trigger may stand alone ("ink wash, a park") or open a sentence ("Ink Wash Drawing Of a park")."""
    text = _NET_RE.sub("", caption)
    spans = []
    for word in {w.strip() for t in triggers for w in t.split(",")} - {""}:
        pattern = r"\s+".join(map(re.escape, word.split()))
        m = re.search(rf"(?<!\w){pattern}(?!\w)", text, re.IGNORECASE)
        if m:
            spans.append(m.span())
    spans = [s for s in sorted(spans) if not any(o != s and o[0] <= s[0] and s[1] <= o[1] for o in spans)]
    if not spans:
        return ""
    # a phrase that ran on into the sentence runs on into the box caption too
    runs_on = re.match(r"[ \t]+\w", text[spans[-1][1] :])
    return ", ".join(text[x:y] for x, y in spans) + (" " if runs_on else "\n")


def global_tags(prompt: str) -> list[str]:
    """The <lora:...> style tags outside the boxes."""
    parsed = _parse(prompt)
    if parsed is None:
        return []
    root, before, after = parsed
    return _NET_RE.findall(before + root["summary"]["caption"] + after)


def reduce_prompt(prompt: str, mask, region, out_size, triggers=()) -> Result:
    """`mask` is a bool array (rows, columns) in picture pixels, `region` the part of the picture shown on
    the generated canvas, `out_size` that canvas's (width, height), `triggers` the global LoRAs' trigger words."""
    parsed = _parse(prompt)
    if parsed is None:
        return Result(prompt, "not_layout")
    root, before, after = parsed

    h, w = mask.shape
    oy, ox = h // 2, w // 2
    boxes = [(b[1] + ox, b[0] + oy, b[3] + ox, b[2] + oy) for b in (it["bbox"] for it in root["items"])]

    used, items = [], []
    for i in _pick(boxes, mask):
        bbox = _to_canvas(boxes[i], region, out_size)
        if bbox is not None:
            used.append(i)
            items.append({**root["items"][i], "bbox": bbox})
    if not items:
        return Result(prompt, "no_box")

    summary = dict(root["summary"])
    captions = "\n".join(_NET_RE.sub("", it["caption"]).strip() for it in items)
    words = _kept_triggers(summary["caption"], triggers)
    summary["caption"] = words + captions
    if "canvas" in summary and tuple(region) != (0, 0, w, h):
        summary["canvas"] = "single"  # a crop shows one part, not the page

    text = json.dumps({**root, "summary": summary, "items": items}, ensure_ascii=False, separators=(",", ":"))
    # LoRAs are nearly always outside the boxes: those tags always stay, with any trigger words typed next to them
    tags = _NET_RE.findall(before + root["summary"]["caption"] + after)
    outside = " ".join([_kept_triggers(after, triggers).strip(), *tags]).strip()
    if outside:
        text += "\n" + outside
    return Result(text.replace(_OPEN, "\\(").replace(_CLOSE, "\\)"), "reduced", used)
