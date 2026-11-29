# Writes the multi-panel starter layouts into JSONscenes/Templates/.
# Run with any Python 3: python tools/make_panel_templates.py
# Each template only lays out the page: the panel boxes, a page caption that names every panel and
# where it sits, and "[FILL IN ...]" spots for the story, style and each panel's content.
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "JSONscenes", "Templates")

MARGIN = 24  # page border, px
GUTTER = 16  # gap between panels, px

# every template is one 1280 x 1280 page (the owner's working size); the arrangement alone sets the panel shapes
PAGE = (1280, 1280)

# name, page size, arrangement in words, panels as (x0, y0, x1, y1) fractions of the page inside the border + where it sits
TEMPLATES = [
    ("2 panels - side by side", PAGE, "two equal panels side by side", [
        ((0, 0, 1 / 2, 1), "the left half of the page"),
        ((1 / 2, 0, 1, 1), "the right half of the page"),
    ]),
    ("2 panels - stacked", PAGE, "two equal panels, one above the other", [
        ((0, 0, 1, 1 / 2), "the top half of the page"),
        ((0, 1 / 2, 1, 1), "the bottom half of the page"),
    ]),
    ("2 panels - big left, narrow right", PAGE, "a large panel on the left and a narrow panel on the right", [
        ((0, 0, 2 / 3, 1), "the large panel filling the left two thirds of the page"),
        ((2 / 3, 0, 1, 1), "the narrow panel filling the right third of the page"),
    ]),
    ("3 panels - three across", PAGE, "three equal tall panels side by side", [
        ((0, 0, 1 / 3, 1), "the left third of the page"),
        ((1 / 3, 0, 2 / 3, 1), "the middle third of the page"),
        ((2 / 3, 0, 1, 1), "the right third of the page"),
    ]),
    ("3 panels - three rows", PAGE, "three equal wide panels stacked from top to bottom", [
        ((0, 0, 1, 1 / 3), "the top row of the page"),
        ((0, 1 / 3, 1, 2 / 3), "the middle row of the page"),
        ((0, 2 / 3, 1, 1), "the bottom row of the page"),
    ]),
    ("3 panels - big left, two right", PAGE, "one large panel on the left and two smaller panels stacked on the right", [
        ((0, 0, 1 / 2, 1), "the large panel filling the left half of the page"),
        ((1 / 2, 0, 1, 1 / 2), "the top right of the page"),
        ((1 / 2, 1 / 2, 1, 1), "the bottom right of the page"),
    ]),
    ("3 panels - wide top, two below", PAGE, "one wide panel across the top and two panels side by side below it", [
        ((0, 0, 1, 1 / 2), "the wide panel across the top half of the page"),
        ((0, 1 / 2, 1 / 2, 1), "the bottom left of the page"),
        ((1 / 2, 1 / 2, 1, 1), "the bottom right of the page"),
    ]),
    ("3 panels - two on top, wide below", PAGE, "two panels side by side on top and one wide panel across the bottom", [
        ((0, 0, 1 / 2, 1 / 2), "the top left of the page"),
        ((1 / 2, 0, 1, 1 / 2), "the top right of the page"),
        ((0, 1 / 2, 1, 1), "the wide panel across the bottom half of the page"),
    ]),
    ("4 panels - 2x2 grid", PAGE, "four equal panels in a two by two grid", [
        ((0, 0, 1 / 2, 1 / 2), "the top left of the page"),
        ((1 / 2, 0, 1, 1 / 2), "the top right of the page"),
        ((0, 1 / 2, 1 / 2, 1), "the bottom left of the page"),
        ((1 / 2, 1 / 2, 1, 1), "the bottom right of the page"),
    ]),
    ("4 panels - four rows", PAGE, "four equal wide panels stacked from top to bottom", [
        ((0, 0, 1, 1 / 4), "the first row, at the top of the page"),
        ((0, 1 / 4, 1, 1 / 2), "the second row from the top"),
        ((0, 1 / 2, 1, 3 / 4), "the third row from the top"),
        ((0, 3 / 4, 1, 1), "the last row, at the bottom of the page"),
    ]),
    ("4 panels - wide top, three below", PAGE, "one wide panel across the top and three panels side by side below it", [
        ((0, 0, 1, 1 / 2), "the wide panel across the top half of the page"),
        ((0, 1 / 2, 1 / 3, 1), "the bottom left of the page"),
        ((1 / 3, 1 / 2, 2 / 3, 1), "the bottom middle of the page"),
        ((2 / 3, 1 / 2, 1, 1), "the bottom right of the page"),
    ]),
    ("4 panels - big left, three right", PAGE, "one large panel on the left and three smaller panels stacked on the right", [
        ((0, 0, 3 / 5, 1), "the large panel filling the left of the page"),
        ((3 / 5, 0, 1, 1 / 3), "the top right of the page"),
        ((3 / 5, 1 / 3, 1, 2 / 3), "the middle right of the page"),
        ((3 / 5, 2 / 3, 1, 1), "the bottom right of the page"),
    ]),
    ("5 panels - two over three", PAGE, "two panels side by side on top and three panels side by side below them", [
        ((0, 0, 1 / 2, 1 / 2), "the top left of the page"),
        ((1 / 2, 0, 1, 1 / 2), "the top right of the page"),
        ((0, 1 / 2, 1 / 3, 1), "the bottom left of the page"),
        ((1 / 3, 1 / 2, 2 / 3, 1), "the bottom middle of the page"),
        ((2 / 3, 1 / 2, 1, 1), "the bottom right of the page"),
    ]),
    ("5 panels - three over two", PAGE, "three panels side by side on top and two panels side by side below them", [
        ((0, 0, 1 / 3, 1 / 2), "the top left of the page"),
        ((1 / 3, 0, 2 / 3, 1 / 2), "the top middle of the page"),
        ((2 / 3, 0, 1, 1 / 2), "the top right of the page"),
        ((0, 1 / 2, 1 / 2, 1), "the bottom left of the page"),
        ((1 / 2, 1 / 2, 1, 1), "the bottom right of the page"),
    ]),
    ("5 panels - wide top, 2x2 below", PAGE, "one wide panel across the top and four panels in a two by two grid below it", [
        ((0, 0, 1, 1 / 3), "the wide panel across the top of the page"),
        ((0, 1 / 3, 1 / 2, 2 / 3), "the middle left of the page"),
        ((1 / 2, 1 / 3, 1, 2 / 3), "the middle right of the page"),
        ((0, 2 / 3, 1 / 2, 1), "the bottom left of the page"),
        ((1 / 2, 2 / 3, 1, 1), "the bottom right of the page"),
    ]),
]

# Collages: soft-edged vignettes floating in mist instead of bordered panels. Wider margins and gaps leave
# room for the clouds, light and patterns between them, and columns are staggered so the page reads loose, not as a grid.
COLLAGE_MARGIN = 80
COLLAGE_GUTTER = 56

COLLAGES = [
    ("3 collage - one large, two small", PAGE, "one large vignette on the left and two smaller vignettes staggered on the right", [
        ((0, 0.04, 0.58, 0.96), "the large vignette on the left"),
        ((0.58, 0, 1, 0.46), "the upper right"),
        ((0.58, 0.54, 1, 1), "the lower right"),
    ]),
    ("3 collage - diagonal cascade", PAGE, "three vignettes stepping down diagonally from the upper left to the lower right", [
        ((0, 0, 0.5, 1 / 3), "the upper left"),
        ((0.25, 1 / 3, 0.75, 2 / 3), "the centre"),
        ((0.5, 2 / 3, 1, 1), "the lower right"),
    ]),
    ("3 collage - one above, two below", PAGE, "one wide vignette across the upper middle and two vignettes side by side below it", [
        ((0.1, 0, 0.9, 0.5), "the wide vignette across the upper middle"),
        ((0, 0.5, 0.5, 1), "the lower left"),
        ((0.5, 0.5, 1, 1), "the lower right"),
    ]),
    ("4 collage - staggered pairs", PAGE, "four vignettes in two columns, the right column set lower than the left", [
        ((0, 0, 0.5, 0.44), "the upper left"),
        ((0.5, 0.12, 1, 0.56), "the upper right, set a little lower"),
        ((0, 0.44, 0.5, 0.88), "the lower left"),
        ((0.5, 0.56, 1, 1), "the lower right, set a little lower"),
    ]),
    ("4 collage - large, three around", PAGE, "one large vignette in the upper left with three smaller vignettes around its right and lower sides", [
        ((0, 0, 0.62, 0.62), "the large vignette in the upper left"),
        ((0.62, 0.08, 1, 0.5), "the right side"),
        ((0.06, 0.62, 0.5, 1), "the lower left"),
        ((0.5, 0.62, 1, 1), "the lower right"),
    ]),
    ("4 collage - wide middle", PAGE, "a wide vignette across the middle, one small vignette above it and two below it", [
        ((0.22, 0, 0.78, 0.3), "the top centre"),
        ((0, 0.3, 1, 0.68), "the wide vignette across the middle"),
        ((0.04, 0.68, 0.5, 1), "the lower left"),
        ((0.5, 0.68, 0.96, 1), "the lower right"),
    ]),
    ("5 collage - tall centre, four around", PAGE, "one tall vignette in the centre with two vignettes stacked on each side", [
        ((0.3, 0.04, 0.7, 0.96), "the tall vignette in the centre"),
        ((0, 0, 0.3, 0.46), "the upper left"),
        ((0, 0.46, 0.3, 0.92), "the lower left"),
        ((0.7, 0.08, 1, 0.54), "the upper right"),
        ((0.7, 0.54, 1, 1), "the lower right"),
    ]),
    ("5 collage - scattered", PAGE, "five vignettes of different sizes scattered loosely across the canvas", [
        ((0, 0, 0.44, 0.38), "the upper left"),
        ((0.44, 0.04, 1, 0.38), "the upper right"),
        ((0.12, 0.38, 0.6, 0.72), "the middle left"),
        ((0.6, 0.38, 1, 0.8), "the middle right"),
        ((0.02, 0.72, 0.52, 1), "the bottom left"),
    ]),
    ("5 collage - two over three", PAGE, "two vignettes on top and three vignettes staggered below them", [
        ((0.04, 0, 0.5, 0.46), "the upper left"),
        ((0.5, 0.04, 0.96, 0.5), "the upper right"),
        ((0, 0.5, 1 / 3, 0.94), "the lower left"),
        ((1 / 3, 0.56, 2 / 3, 1), "the bottom centre, set a little lower"),
        ((2 / 3, 0.5, 1, 0.94), "the lower right"),
    ]),
    ("6 collage - staggered 3x2", PAGE, "six vignettes in three columns of two, the middle column set lower", [
        ((0, 0, 1 / 3, 0.46), "the upper left"),
        ((1 / 3, 0.08, 2 / 3, 0.54), "the upper centre, set a little lower"),
        ((2 / 3, 0, 1, 0.46), "the upper right"),
        ((0, 0.46, 1 / 3, 0.92), "the lower left"),
        ((1 / 3, 0.54, 2 / 3, 1), "the lower centre, set a little lower"),
        ((2 / 3, 0.46, 1, 0.92), "the lower right"),
    ]),
    ("6 collage - large with five around", PAGE, "one large vignette in the upper left, two smaller ones down the right side and three along the bottom", [
        ((0, 0, 0.64, 0.64), "the large vignette in the upper left"),
        ((0.64, 0, 1, 0.32), "the upper right"),
        ((0.64, 0.32, 1, 0.64), "the middle right"),
        ((0, 0.64, 1 / 3, 1), "the bottom left"),
        ((1 / 3, 0.64, 2 / 3, 1), "the bottom centre"),
        ((2 / 3, 0.64, 1, 1), "the bottom right"),
    ]),
    ("6 collage - two columns of three", PAGE, "six vignettes in two columns of three, the right column set lower than the left", [
        ((0, 0, 0.5, 0.3), "the top left"),
        ((0.5, 0.1, 1, 0.4), "the top right, set a little lower"),
        ((0, 0.3, 0.5, 0.6), "the middle left"),
        ((0.5, 0.4, 1, 0.7), "the middle right, set a little lower"),
        ((0, 0.6, 0.5, 0.9), "the bottom left"),
        ((0.5, 0.7, 1, 1), "the bottom right, set a little lower"),
    ]),
]

COLLAGE_META = ["dreamy", "ethereal", "soft cloud-edged vignettes", "drifting mist", "glowing light", "soft vignette"]

NUMBER_WORDS = {2: "two", 3: "three", 4: "four", 5: "five", 6: "six"}


def edge(frac: float, size: int, low: bool, margin: int = MARGIN, gutter: int = GUTTER) -> int:
    """A panel edge in px: the page border on the outside, half a gutter on each side of an inner seam."""
    inner = size - 2 * margin
    pos = margin + frac * inner
    if 0 < frac < 1:
        pos += gutter / 2 if low else -gutter / 2
    return round(pos)


def build(name, size, arrangement, panels):
    width, height = size
    n = len(panels)
    where = " ".join(f"Panel {i} is {pos}." for i, (_, pos) in enumerate(panels, 1))
    caption = (
        f"A comic page with {NUMBER_WORDS[n]} panels: {arrangement}. "
        "Each panel has a thin black border, and the panels are separated by narrow white gutters. "
        f"{where} "
        f"The panels are read in order from panel 1 to panel {n}. "
        "[FILL IN: the story across the panels, the characters, the setting and the art style.]"
    )
    items = []
    for i, ((x0, y0, x1, y1), pos) in enumerate(panels, 1):
        bbox = [edge(x0, width, True), edge(y0, height, True), edge(x1, width, False), edge(y1, height, False)]
        items.append({
            "label": "object",
            "caption": f"Panel {i}, {pos}: [FILL IN: what this panel shows]",
            "bbox": bbox,
        })
    return {
        "width": width,
        "height": height,
        "bbox_coord_space": "abs",
        "bbox_format": "xyxy",
        "summary": {"canvas": "multi_panel", "caption": caption},
        "items": items,
    }


def build_collage(name, size, arrangement, vignettes):
    width, height = size
    n = len(vignettes)
    where = " ".join(f"Vignette {i} is {pos}." for i, (_, pos) in enumerate(vignettes, 1))
    caption = (
        f"A dreamy collage of {NUMBER_WORDS[n]} vignettes on one canvas: {arrangement}. "
        "There are no panel borders, frames, gutters or straight edges. Each vignette is seen through a soft, uneven, "
        "cloud-like opening whose edges dissolve into the space around it. "
        "Between and around the vignettes, drifting clouds, soft mist, glowing light, floating motes and faint flowing "
        "patterns fill the canvas and blend the scenes together, fading into a soft vignette at the outer edges. "
        f"{where} "
        "[FILL IN: the theme that ties the vignettes together, the characters, the setting and the art style.] "
        "[FILL IN: the colours of the mist and light.]"
    )
    items = []
    for i, ((x0, y0, x1, y1), pos) in enumerate(vignettes, 1):
        bbox = [
            edge(x0, width, True, COLLAGE_MARGIN, COLLAGE_GUTTER),
            edge(y0, height, True, COLLAGE_MARGIN, COLLAGE_GUTTER),
            edge(x1, width, False, COLLAGE_MARGIN, COLLAGE_GUTTER),
            edge(y1, height, False, COLLAGE_MARGIN, COLLAGE_GUTTER),
        ]
        items.append({
            "label": "object",
            "caption": f"Vignette {i}, {pos}: [FILL IN: what this vignette shows], its edges fading into soft mist and cloud",
            "bbox": bbox,
        })
    return {
        "width": width,
        "height": height,
        "bbox_coord_space": "abs",
        "bbox_format": "xyxy",
        "summary": {"canvas": "collage", "caption": caption, "meta": COLLAGE_META},
        "items": items,
    }


def write(name, data):
    with open(os.path.join(OUT, name + ".json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=2)
        f.write("\n")


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, size, arrangement, panels in TEMPLATES:
        write(name, build(name, size, arrangement, panels))
    for name, size, arrangement, vignettes in COLLAGES:
        write(name, build_collage(name, size, arrangement, vignettes))
    print(f"wrote {len(TEMPLATES)} panel templates and {len(COLLAGES)} collage templates to {OUT}")


if __name__ == "__main__":
    main()
