# depth tests. Run with the venv python, no pytest needed. The last one runs the real model
# and is skipped when its file is not installed.
import os
import sys
import unittest

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from lib_moss_layout.depth import MODEL_FILE, DepthError, depth_map, png_data_url, read_image  # noqa: E402

MODEL = os.path.join(ROOT, "..", "..", "models", "ControlNetPreprocessor", "depth_anything_v2", MODEL_FILE)


class DepthTests(unittest.TestCase):
    def test_image_round_trip(self):
        image = read_image(png_data_url(Image.new("RGB", (30, 20), "red")))
        self.assertEqual((image.size, image.mode, image.getpixel((0, 0))), ((30, 20), "RGB", (255, 0, 0)))

    def test_bad_images_are_refused(self):
        for bad in ("", "http://example.com/x.png", "data:image/png;base64,AAAA", "data:text/plain;base64,AAAA"):
            with self.assertRaises(DepthError):
                read_image(bad)

    def test_missing_model_says_where_it_goes(self):
        with self.assertRaisesRegex(DepthError, MODEL_FILE):
            depth_map(Image.new("RGB", (8, 8)), os.path.join("nowhere", MODEL_FILE))

    @unittest.skipUnless(os.path.isfile(MODEL), "depth model not installed")
    def test_map_keeps_the_size_and_spans_black_to_white(self):
        image = Image.new("RGB", (400, 240), "skyblue")
        image.paste("saddlebrown", (120, 60, 280, 240))
        depth = depth_map(image, MODEL)
        self.assertEqual(depth.size, (400, 240))
        self.assertEqual(depth.convert("L").getextrema(), (0, 255))


if __name__ == "__main__":
    unittest.main()
