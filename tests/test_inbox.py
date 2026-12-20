# inbox tests: one waiting "open this scene" request at a time. Run with the venv python, no pytest needed.
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from lib_moss_layout.inbox import Inbox, InboxError  # noqa: E402

PNG = "data:image/png;base64,iVBORw0KGgo="


class InboxTests(unittest.TestCase):
    def test_put_take_once(self):
        box = Inbox()
        box.put("Sent/a red ball.json", PNG)
        self.assertEqual(box.take(), {"scene": "Sent/a red ball.json", "image": PNG,
                                      "keep_lora": False, "keep_characters": False})
        self.assertIsNone(box.take())

    def test_keep_options_travel_with_the_scene(self):
        box = Inbox()
        box.put("one.json", keep_lora=True, keep_characters=True)
        pending = box.take()
        self.assertTrue(pending["keep_lora"])
        self.assertTrue(pending["keep_characters"])

    def test_newest_wins(self):
        box = Inbox()
        box.put("one.json")
        box.put("two.json")
        self.assertEqual(box.take()["scene"], "two.json")
        self.assertIsNone(box.take())

    def test_rejects_bad_image(self):
        with self.assertRaises(InboxError):
            Inbox().put("one.json", "http://example.com/x.png")

    def test_rejects_empty_scene(self):
        with self.assertRaises(InboxError):
            Inbox().put("   ")


if __name__ == "__main__":
    unittest.main()
