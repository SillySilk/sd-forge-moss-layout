# reading a layout from a picture's details. Run with the venv python, no pytest needed.
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lib_moss_layout.picture import layout_prompt  # noqa: E402

LAYOUT = '{"summary":{"canvas":"single","caption":"a park"},"items":[{"label":"object","caption":"a bench","bbox":[0,0,100,100]}],"bbox_coord_space":"abs_centralized","bbox_format":"yxyx"}'
DETAILS = "Steps: 20, Sampler: Euler, CFG scale: 4, Seed: 1, Size: 1024x768, Hires upscale: 2"


class PictureTests(unittest.TestCase):
    def test_prompt_and_size(self):
        r = layout_prompt(f"{LAYOUT} <lora:ink:1>\nNegative prompt: blurry\n{DETAILS}", (2048, 1536))
        self.assertEqual(r, {"prompt": f"{LAYOUT} <lora:ink:1>", "width": 1024, "height": 768})

    def test_no_negative(self):
        self.assertEqual(layout_prompt(f"{LAYOUT}\n{DETAILS}", (8, 8))["prompt"], LAYOUT)

    def test_extra_on_its_own_line(self):
        self.assertEqual(layout_prompt(f"{LAYOUT}\nink wash\n{DETAILS}", (8, 8))["prompt"], f"{LAYOUT}\nink wash")

    def test_only_masked_uses_the_picture_size(self):
        r = layout_prompt(f"{LAYOUT}\n{DETAILS}, Inpaint area: Only masked", (1280, 960))
        self.assertEqual((r["width"], r["height"]), (1280, 960))

    def test_no_details_uses_the_picture_size(self):
        r = layout_prompt(LAYOUT, (640, 480))
        self.assertEqual((r["prompt"], r["width"], r["height"]), (LAYOUT, 640, 480))

    def test_not_a_layout(self):
        for info in (None, "", f"a red ball\n{DETAILS}", f"a {{red|blue}} ball\nNegative prompt: {LAYOUT}\n{DETAILS}"):
            self.assertIsNone(layout_prompt(info, (8, 8)))


if __name__ == "__main__":
    unittest.main()
