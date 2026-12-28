# boxes-from-a-picture tests, with a stand-in for the LoRA Forge app. Run with the venv python, no pytest needed.
import json
import os
import sys
import tempfile
import time
import unittest
from unittest import mock

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from lib_moss_layout import lora_forge as lf  # noqa: E402

FAKE = """
import json, sys, time
args = sys.argv[1:]
print("[Layout] finding boxes", flush=True)
mode = args[0]
if mode.endswith("slow"): time.sleep(60)
if mode.endswith("bad"):
    print("[Layout] ERROR: no describe model set", flush=True); print("noise", flush=True); sys.exit(1)
if not any(a.startswith("--recheck=") for a in args):  # LoRA Forge says this whether or not it gets an answer
    found = args[2] + ".cast.json"
    json.dump([{"n": 1, "name": "Man", "bbox": [0, 50, 100, 200]}, {"n": 2, "name": "Dog", "bbox": None}], open(found, "w"))
    print("CANVAS 200 400", flush=True); print("CANVAS 1 1", flush=True)
    print("[Layout] WHO_IS_WHO " + (args[1] + ".elsewhere"), flush=True)  # as if read from the picture: the path is not used
    said = sys.stdin.readline() if "--who" in args else ""
print("[Layout] could not find where this text is: OPEN", flush=True)
draft = {"args": args[3:]}
if "--who" in args: draft["said"] = json.loads(said)
for a in args:
    if a.startswith("--recheck="): draft["recheck"] = json.load(open(a[10:], encoding="utf-8"))
json.dump(draft, open(args[2], "w", encoding="utf-8"))
"""


class JobTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        fake = os.path.join(self.dir.name, "fake.py")
        with open(fake, "w", encoding="utf-8") as f:
            f.write(FAKE)
        for p in (mock.patch.object(lf, "HELPER", fake), mock.patch.object(lf, "app_python", lambda folder: sys.executable)):
            p.start()
            self.addCleanup(p.stop)
        self.released = 0
        self.job = lf.BoxesJob(self.free)

    def free(self):
        def release():
            self.released += 1
        return release

    def folder(self, name):
        path = os.path.join(self.dir.name, name)
        os.makedirs(path, exist_ok=True)
        return path

    def wait(self):
        end = time.time() + 20
        while self.job.status()["running"] and time.time() < end:
            time.sleep(0.05)
        return self.job.status()

    def test_layout_comes_back(self):
        n = self.job.start(self.folder("ok"), Image.new("RGB", (8, 8)), omit=("style", "text"), canvas="single", think=True)
        s = self.wait()
        self.assertEqual((s["id"], s["running"], s["error"], s["unplaced"]), (n, False, "", 1))
        self.assertEqual(s["layout"]["args"], ["--omit=style,text", "--canvas=single", "--think"])
        self.assertEqual(self.released, 1)

    def test_recheck_sends_only_what_lora_forge_knows(self):
        layout = {"items": [{"label": "text", "caption": "a sign", "text": '"OPEN"', "bbox": [0, 0, 9, 9], "hidden": True}]}
        self.job.start(self.folder("ok"), Image.new("RGB", (8, 8)), recheck=layout)
        self.assertNotIn("hidden", self.wait()["layout"]["recheck"]["items"][0])

    def ask(self):
        n = self.job.start(self.folder("ok"), Image.new("RGB", (8, 8)), who=True)
        end = time.time() + 20
        while not self.job.status()["who"] and time.time() < end:
            time.sleep(0.05)
        return n

    def test_people_are_named(self):
        n = self.ask()
        self.assertEqual(self.job.status()["who"], [{"n": 1, "name": "Man", "box": [0, 0.125, 0.5, 0.5]}, {"n": 2, "name": "Dog", "box": None}])
        for picks in ({"3": {"unknown": "unknown man"}}, {"1": {"unknown": "someone"}}):
            with self.assertRaisesRegex(lf.BoxesError, "does not fit"):
                self.job.answer(n, picks)
        with self.assertRaisesRegex(lf.BoxesError, "not waiting"):
            self.job.answer(n + 1, {})
        mira = {"abbr": "MR", "name": "Mira Réed", "description": "a courier"}
        self.job.answer(n, {"1": {**mira, "tags": ["x"]}, "2": {"unknown": "unknown woman"}})
        s = self.wait()
        self.assertEqual((s["error"], s["who"]), ("", None))
        self.assertEqual(s["layout"]["said"], {"1": mira, "2": {"unknown": "unknown woman"}})

    def test_signal_without_people_is_ignored(self):
        with mock.patch.object(self.job, "_ask_page") as ask, mock.patch.object(lf.os.path, "isfile", lambda p: not p.endswith(".cast.json")):
            self.job.start(self.folder("ok"), Image.new("RGB", (8, 8)), who=True)
            time.sleep(1)
            self.job.stop()
            self.wait()
        ask.assert_not_called()

    def test_stop_while_waiting_for_names(self):
        self.ask()
        self.job.stop()
        self.assertEqual((self.wait()["error"], self.released), ("stopped", 1))

    def test_closed_page_does_not_hold_the_gpu(self):
        with mock.patch.object(lf, "PAGE_GONE", 0.5):
            self.ask()
            time.sleep(4)
            s = self.job.status()
        self.assertEqual((s["running"], self.released), (False, 1))
        self.assertIn("nobody answered", s["error"])

    def test_switched_off_never_asks(self):
        with mock.patch.object(self.job, "_ask_page") as ask:
            self.job.start(self.folder("ok"), Image.new("RGB", (8, 8)))
            self.assertEqual(self.wait()["error"], "")
        ask.assert_not_called()

    def test_recheck_never_asks(self):
        self.job.start(self.folder("ok"), Image.new("RGB", (8, 8)), recheck={"items": []}, who=True)
        self.assertNotIn("--who", self.wait()["layout"]["args"])

    def test_error_line_is_shown(self):
        self.job.start(self.folder("bad"), Image.new("RGB", (8, 8)))
        s = self.wait()
        self.assertEqual((s["layout"], s["error"]), (None, "no describe model set"))
        self.assertEqual(self.released, 1)

    def test_stop_and_one_at_a_time(self):
        self.job.start(self.folder("slow"), Image.new("RGB", (8, 8)))
        with self.assertRaisesRegex(lf.BoxesError, "still working"):
            self.job.start(self.folder("ok"), Image.new("RGB", (8, 8)))
        self.job.stop()
        self.assertEqual(self.wait()["error"], "stopped")
        self.assertEqual(self.released, 1)

    def test_busy_forge_starts_nothing(self):
        def busy():
            raise lf.BoxesError("busy")
        job = lf.BoxesJob(busy)
        with self.assertRaises(lf.BoxesError):
            job.start(self.folder("ok"), Image.new("RGB", (8, 8)))
        self.assertFalse(job.status()["running"])


class AnswerTests(unittest.TestCase):
    def test_unknowns_are_numbered_by_lora_forge(self):
        import io
        sys.path.insert(0, os.path.join(ROOT, "tools"))
        from lora_forge_run import WhoAnswers
        sent = {"10": {"unknown": "unknown man"}, "2": {"unknown": "unknown man"}, "3": {"abbr": "MR", "name": "Mira"}}
        got = json.loads(WhoAnswers(io.StringIO(json.dumps(sent) + "\n"), lambda kinds: [f"{k} {i}" for i, k in enumerate(kinds)]).readline())
        self.assertEqual((got["2"]["name"], got["10"]["name"], got["3"]), ("unknown man 0", "unknown man 1", sent["3"]))
        self.assertTrue(got["2"]["unknown"])
        self.assertEqual(WhoAnswers(io.StringIO("STOP\n"), None).readline(), "STOP\n")


class FolderTests(unittest.TestCase):
    def test_says_what_is_missing(self):
        with tempfile.TemporaryDirectory() as d:
            for folder, words in (("", "Set its folder"), (d, "no LoRA Forge")):
                with self.assertRaisesRegex(lf.BoxesError, words):
                    lf.app_python(folder)
            os.makedirs(os.path.join(d, "scripts"))
            open(os.path.join(d, "scripts", "moss_layout_run.py"), "w").close()
            with self.assertRaisesRegex(lf.BoxesError, "install.bat"):
                lf.app_python(d)


if __name__ == "__main__":
    unittest.main()
