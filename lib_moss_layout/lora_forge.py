"""Boxes from a picture, made by the LoRA Forge app installed on this PC. No Forge imports.

LoRA Forge owns the vision model, its settings and the whole method; this only runs it on one
picture in the background, through tools/lora_forge_run.py and LoRA Forge's own Python."""

import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
from collections import deque

OMIT = ("style", "color", "lighting", "background", "text", "characters")
CANVASES = ("auto", "single", "multi_panel", "collage")
HELPER = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "lora_forge_run.py")
UNPLACED = "could not find where this text is"  # LoRA Forge's log line for words it read but could not box
WHO_IS_WHO = "[Layout] WHO_IS_WHO "  # the people it found are in <out>.cast.json; it waits for one line on stdin
UNKNOWNS = ("unknown man", "unknown woman")
PAGE_GONE = 180  # seconds without the page asking how it goes, while it waits for names; a tab in the background asks once a minute
ITEM_KEYS = ("label", "caption", "bbox", "text", "tags")  # a layout holds nothing else as LoRA Forge sees it


class BoxesError(Exception):
    """Shown to the user as it is."""


def app_python(folder: str) -> str:
    """LoRA Forge's Python, or a BoxesError that says what to do."""
    folder = (folder or "").strip().strip('"')
    if not folder:
        raise BoxesError("this needs the LoRA Forge app. Set its folder in Settings, MOSS Layout")
    python = os.path.join(folder, ".venv", "Scripts", "python.exe")
    if not os.path.isfile(os.path.join(folder, "scripts", "moss_layout_run.py")):
        raise BoxesError(f"no LoRA Forge with box captions in {folder}. Check the folder in Settings, MOSS Layout, or update LoRA Forge")
    if not os.path.isfile(python):
        raise BoxesError(f"LoRA Forge in {folder} is not installed yet. Run its install.bat first")
    return python


def clean_env() -> dict:
    """This process's environment without its own Python's settings, which would mislead LoRA Forge's."""
    env = {k: v for k, v in os.environ.items() if k.upper() not in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV", "__PYVENV_LAUNCHER__")}
    env.update(PYTHONIOENCODING="utf-8", PYTHONUTF8="1", PYTHONWARNINGS="ignore::UserWarning")
    return env


def clean_picks(picks: dict, count: int) -> dict:
    """The page's answer as LoRA Forge reads it: {"1": {"abbr", "name", "description"} or {"unknown": kind}}."""
    out = {}
    for n, p in picks.items():
        if not str(n).isdigit() or not 1 <= int(n) <= count or not isinstance(p, dict):
            raise BoxesError("that answer does not fit the people found")
        if p.get("unknown") in UNKNOWNS:
            out[str(n)] = {"unknown": p["unknown"]}
        elif p.get("abbr") and p.get("name"):
            out[str(n)] = {k: str(p.get(k) or "") for k in ("abbr", "name", "description")}
        else:
            raise BoxesError("that answer does not fit the people found")
    return out


def _plain(line: str) -> str:
    line = line.strip()
    return line[len("[Layout]"):].strip() if line.startswith("[Layout]") else ""


class BoxesJob:
    """One run at a time. `free_gpu()` runs first; it returns a function that ends its hold on the GPU, and raises BoxesError when Forge is busy."""

    def __init__(self, free_gpu):
        self._free_gpu = free_gpu
        self._lock = threading.Lock()
        self._proc = None
        self._stopped = False
        self._answer = None  # the line that goes to LoRA Forge, once the page has named the people
        self._answered = threading.Event()
        self._seen = 0.0  # when the page last asked
        self._state = {"id": 0, "running": False, "line": "", "layout": None, "error": "", "unplaced": 0, "who": None}

    def status(self) -> dict:
        """`who` is the people found, [{"n", "name", "box"}], while the run waits for their names; else None."""
        with self._lock:
            self._seen = time.monotonic()
            return dict(self._state)

    def start(self, folder: str, image, omit=(), canvas: str = "auto", think: bool = False, recheck=None, who: bool = False) -> int:
        """`image` is a PIL picture; `recheck` a layout whose text is read again instead of a new layout;
        `who` stops to ask who the people are (see status and answer)."""
        python = app_python(folder)
        if canvas not in CANVASES or set(omit) - set(OMIT):
            raise BoxesError("unknown option")
        with self._lock:
            if self._state["running"]:
                raise BoxesError("it is still working on the last picture")
            self._stopped = False
            self._answer = None
            self._answered.clear()
            self._state = {"id": self._state["id"] + 1, "running": True, "line": "Starting…", "layout": None, "error": "", "unplaced": 0, "who": None}
            job = self._state["id"]
        try:
            release = self._free_gpu()
        except BaseException:
            with self._lock:
                self._state["running"] = False
            raise
        threading.Thread(target=self._run, args=(python, folder.strip().strip('"'), image, tuple(omit), canvas, think, recheck, who and not recheck, release), daemon=True).start()
        return job

    def answer(self, job: int, picks: dict):
        with self._lock:
            if self._state["id"] != job or self._state["who"] is None:
                raise BoxesError("it is not waiting for names any more")
            self._answer = json.dumps(clean_picks(picks, len(self._state["who"])), ensure_ascii=False)
            self._state["who"] = None
        self._answered.set()

    def stop(self):
        with self._lock:
            if not self._state["running"]:
                return
            self._stopped = True
            self._answered.set()
            if self._proc:
                self._proc.kill()

    def _run(self, python, folder, image, omit, canvas, think, recheck, who, release):
        layout, error, unplaced = None, "", 0
        work = tempfile.mkdtemp(prefix="moss-boxes-")
        try:
            picture, out = os.path.join(work, "picture.png"), os.path.join(work, "layout.json")
            image.save(picture)
            cmd = [python, HELPER, folder, picture, out, f"--omit={','.join(omit)}", f"--canvas={canvas}"]
            if think:
                cmd.append("--think")
            if recheck:
                current = os.path.join(work, "recheck.json")
                clean = {**recheck, "items": [{k: v for k, v in it.items() if k in ITEM_KEYS} for it in recheck["items"]]}
                with open(current, "w", encoding="utf-8") as f:
                    json.dump(clean, f, ensure_ascii=False)
                cmd.append(f"--recheck={current}")
            if who:
                cmd.append("--who")
            code, tail, unplaced = self._follow(cmd, folder, out + ".cast.json" if who else "")
            if self._stopped:
                error = "stopped"
            elif code == 0 and os.path.isfile(out):
                with open(out, encoding="utf-8") as f:
                    layout = json.load(f)
            else:
                said = [t for t in map(_plain, tail) if t]
                problem = [t for t in said if t.startswith("ERROR:")]
                error = (problem or said or [t.strip() for t in tail if t.strip()] or [f"LoRA Forge stopped (exit {code})"])[-1].removeprefix("ERROR:").strip()
        except BoxesError as e:
            error = str(e)
        except Exception as e:
            error = "stopped" if self._stopped else f"{type(e).__name__}: {e}"
        finally:
            shutil.rmtree(work, ignore_errors=True)
            release()
            with self._lock:
                self._proc = None
                self._state.update(running=False, layout=layout, error=error, unplaced=unplaced, who=None)

    def _ask_page(self, path, canvas):
        """Show the people found to the page and give its answer to LoRA Forge, which waits meanwhile."""
        with open(path, encoding="utf-8") as f:
            found = json.load(f)
        os.remove(path)  # asked once
        sides = (canvas * 2) or (1, 1, 1, 1)
        people = [{"n": p["n"], "name": p["name"], "box": [v / s for v, s in zip(p["bbox"], sides)] if p.get("bbox") and canvas else None} for p in found]
        with self._lock:
            if self._stopped:
                return
            self._seen = time.monotonic()
            self._state.update(who=people, line="Waiting for names…")
        while not self._answered.wait(2):
            if self._proc.poll() is not None:
                return  # it ended by itself; its log says why
            if time.monotonic() - self._seen > PAGE_GONE:
                self._proc.kill()
                raise BoxesError("nobody answered who the people are, so it was stopped")
        if self._stopped:
            return
        self._proc.stdin.write(self._answer + "\n")
        self._proc.stdin.flush()

    def _follow(self, cmd, folder, cast):
        """`cast` is where LoRA Forge writes the people it found, or "" to never ask. Its log can hold words read
        from the picture, so a log line only says when to look there, never where."""
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        with self._lock:
            if self._stopped:
                return 1, [], 0
            self._proc = subprocess.Popen(cmd, cwd=folder, env=clean_env(), stdin=subprocess.PIPE if cast else subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                          text=True, encoding="utf-8", errors="replace", creationflags=flags)
        tail, unplaced, canvas = deque(maxlen=40), 0, ()
        try:
            for line in self._proc.stdout:
                if not canvas and line.startswith("CANVAS "):  # the helper's first line
                    canvas = tuple(map(int, line.split()[1:3]))
                    continue
                if line.startswith(WHO_IS_WHO):
                    if cast and os.path.isfile(cast):  # without `cast` the helper has answered already: nobody is named
                        self._ask_page(cast, canvas)
                    continue
                tail.append(line)
                unplaced += UNPLACED in line
                said = _plain(line)
                if said:
                    with self._lock:
                        self._state["line"] = said[:160]
            return self._proc.wait(), list(tail), unplaced
        finally:
            if self._proc.poll() is None:  # never leave it on the GPU once Forge has that back
                self._proc.kill()
                self._proc.wait()
            for pipe in (self._proc.stdout, self._proc.stdin):
                if pipe:
                    try:
                        pipe.close()
                    except OSError:
                        pass  # it ended before it read the answer
