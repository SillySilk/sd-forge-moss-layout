# inpaint box filter tests. Run with the venv python, no pytest needed.
import json
import os
import sys
import unittest

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from lib_moss_layout.inpaint import reduce_prompt, visible_region  # noqa: E402

W = H = 1000
FULL = (0, 0, W, H)


def item(caption, x1, y1, x2, y2, **more):
    return {"label": "object", "caption": caption, "bbox": [y1 - H // 2, x1 - W // 2, y2 - H // 2, x2 - W // 2], **more}


def layout(items, extra="", summary=None):
    summary = summary or {"caption": "a walled garden full of flowers", "meta": ["photograph"], "canvas": "single"}
    root = {"summary": summary, "items": items, "bbox_coord_space": "abs_centralized", "bbox_format": "yxyx"}
    return json.dumps(root, ensure_ascii=False, separators=(",", ":")).replace("(", "\\(").replace(")", "\\)") + extra


ROSES = item("red roses", 0, 500, 500, 1000)
TULIPS = item("yellow tulips", 500, 500, 1000, 1000)
BEE = item("a small bee", 200, 700, 240, 740)


def paint(x1, y1, x2, y2):
    m = np.zeros((H, W), dtype=bool)
    m[y1:y2, x1:x2] = True
    return m


def run(prompt, mask, region=FULL, out=(W, H), triggers=()):
    return reduce_prompt(prompt, mask, region, out, triggers)


class ReduceTests(unittest.TestCase):
    def captions(self, r):
        return [i["caption"] for i in json.loads(r.prompt.split("\n")[0])["items"]]

    def test_only_the_painted_box(self):
        r = run(layout([ROSES, TULIPS]), paint(100, 600, 400, 900))
        self.assertEqual((r.status, r.used), ("reduced", [0]))
        self.assertNotIn("tulips", r.prompt)
        self.assertNotIn("walled garden", r.prompt)
        self.assertEqual(json.loads(r.prompt)["summary"], {"caption": "red roses", "meta": ["photograph"], "canvas": "single"})

    def test_graze_is_ignored(self):
        self.assertEqual(run(layout([ROSES, TULIPS]), paint(100, 600, 550, 900)).used, [0])

    def test_both_when_painted_across(self):
        self.assertEqual(run(layout([ROSES, TULIPS]), paint(300, 600, 700, 900)).used, [0, 1])

    def test_small_box_fully_painted_counts(self):
        self.assertEqual(run(layout([ROSES, TULIPS, BEE]), paint(50, 550, 450, 950)).used, [0, 2])

    def test_background_box_counts(self):
        self.assertEqual(run(layout([item("lawn", 0, 0, W, H), ROSES, TULIPS]), paint(100, 600, 400, 900)).used, [0, 1])

    def test_weak_touch_keeps_the_best_box(self):
        # 10% of the paint is in the roses, the rest on empty sky
        r = run(layout([ROSES, TULIPS]), paint(100, 410, 200, 510))
        self.assertEqual(r.used, [0])

    def test_no_box_leaves_prompt_alone(self):
        p = layout([ROSES, TULIPS])
        r = run(p, paint(0, 0, 200, 200))
        self.assertEqual((r.status, r.prompt), ("no_box", p))

    def test_empty_mask_leaves_prompt_alone(self):
        p = layout([ROSES])
        self.assertEqual(run(p, paint(0, 0, 0, 0)).prompt, p)

    def test_plain_prompts_are_not_layouts(self):
        for p in ("a garden", "", "a {red|blue} rose", '{"items": 3}', '{"items": []}', layout([ROSES])[:-9]):
            r = run(p, paint(100, 600, 400, 900))
            self.assertEqual((r.status, r.prompt), ("not_layout", p))

    def test_crop_moves_and_scales_the_box(self):
        # crop 200..600 x 500..900 drawn at 800x800: x2 = (500-200)*2 = 600, clipped left/bottom
        r = run(layout([ROSES]), paint(300, 600, 400, 800), (200, 500, 600, 900), (800, 800))
        self.assertEqual(json.loads(r.prompt)["items"][0]["bbox"], [-400, -400, 400, 200])

    def test_same_size_keeps_positions(self):
        r = run(layout([ROSES]), paint(100, 600, 400, 900))
        self.assertEqual(json.loads(r.prompt)["items"][0]["bbox"], ROSES["bbox"])

    def test_loras(self):
        items = [item("red roses <lora:rose:1>", 0, 500, 500, 1000), item("tulips <lora:tulip:1>", 500, 500, 1000, 1000)]
        summary = {"caption": "inkstyle, soft wash\na garden <lora:sum:0.5>"}
        r = run(layout(items, "\nmisty morning <lora:ink:0.8:1>", summary), paint(100, 600, 400, 900), triggers=["inkstyle, soft wash, unused"])
        for tag in ("<lora:rose:1>", "<lora:sum:0.5>", "<lora:ink:0.8:1>"):
            self.assertEqual(r.prompt.count(tag), 1, tag)
        self.assertNotIn("tulip", r.prompt)
        self.assertNotIn("misty", r.prompt)
        head = json.loads(r.prompt.split("\n")[0])["summary"]["caption"]
        self.assertEqual(head, "inkstyle, soft wash\nred roses")

    def test_trigger_that_opens_a_sentence(self):
        summary = {"caption": "Ink Wash Drawing Of a garden with tulips <lora:ink:1>"}
        r = run(layout([ROSES, TULIPS], "", summary), paint(100, 600, 400, 900), triggers=["Ink Wash Drawing Of "])
        self.assertEqual(json.loads(r.prompt.split("\n")[0])["summary"]["caption"], "Ink Wash Drawing Of red roses")
        self.assertIn("<lora:ink:1>", r.prompt)

    def test_trigger_next_to_the_tag_in_extra(self):
        r = run(layout([ROSES], "\ninkstyle, misty <lora:ink:1>"), paint(100, 600, 400, 900), triggers=["inkstyle"])
        self.assertTrue(r.prompt.endswith("\ninkstyle <lora:ink:1>"))

    def test_trigger_inside_another_word_is_not_kept(self):
        r = run(layout([ROSES], "\n<lora:ink:1>", {"caption": "a drinking fountain"}), paint(100, 600, 400, 900), triggers=["ink"])
        self.assertEqual(json.loads(r.prompt.split("\n")[0])["summary"]["caption"], "red roses")

    def test_parentheses_and_other_text_survive(self):
        r = run(layout([item('rosé "Eden" (climbing)', 0, 500, 500, 1000, text="Ünï", tags=["red"])]), paint(100, 600, 400, 900))
        self.assertIn("\\(climbing\\)", r.prompt)
        self.assertIn("Ünï", r.prompt)
        self.assertEqual(json.loads(r.prompt.replace("\\(", "(").replace("\\)", ")"))["items"][0]["tags"], ["red"])

    def test_emphasis_is_not_escaped(self):
        p = layout([ROSES]).replace("red roses", "(red roses:1.2)")
        self.assertIn('"(red roses:1.2)"', run(p, paint(100, 600, 400, 900)).prompt)

    def test_panels_become_single_in_a_crop(self):
        p = layout([ROSES], summary={"caption": "x", "canvas": "multi_panel"})
        m = paint(100, 600, 400, 900)
        self.assertEqual(json.loads(run(p, m, (0, 500, 500, 1000)).prompt)["summary"]["canvas"], "single")
        self.assertEqual(json.loads(run(p, m).prompt)["summary"]["canvas"], "multi_panel")


class RegionTests(unittest.TestCase):
    def test_crop_wins(self):
        self.assertEqual(visible_region((1000, 1000), (512, 512), 0, (10, 20, 30, 40)), (10, 20, 30, 40))

    def test_stretch(self):
        self.assertEqual(visible_region((1000, 500), (512, 512), 0, None), (0, 0, 1000, 500))

    def test_crop_and_resize(self):
        self.assertEqual(visible_region((1000, 500), (512, 512), 1, None), (250, 0, 750, 500))

    def test_resize_and_fill(self):
        self.assertEqual(visible_region((1000, 500), (512, 512), 2, None), (0, -250, 1000, 750))


if __name__ == "__main__":
    unittest.main()
