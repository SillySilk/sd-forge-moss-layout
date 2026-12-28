"""Boxes from a picture, made by the LoRA Forge app installed on this PC. No Forge imports.

LoRA Forge owns the vision model, its settings and the whole method; this only runs it on one
picture in the background, through tools/lora_forge_run.py and LoRA Forge's own Python."""

import json
import os
import shutil
import subprocess
import tempfile
import threading
from collections import deque

OMIT = ("style", "color", "lighting", "background", "text", "characters")
CANVASES = ("auto", "single", "multi_panel", "collage")
HELPER = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "lora_forge_run.py")
UNPLACED = "could not find where this text is"  # LoRA Forge's log line for words it read but could not box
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
        self._state = {"id": 0, "running": False, "line": "", "layout": None, "error": "", "unplaced": 0}

    def status(self) -> dict:
        with self._lock:
            return dict(self._state)

    def start(self, folder: str, image, omit=(), canvas: str = "auto", think: bool = False, recheck=None) -> int:
        """`image` is a PIL picture; `recheck` a layout whose text is read again instead of a new layout."""
        python = app_python(folder)
        if canvas not in CANVASES or set(omit) - set(OMIT):
            raise BoxesError("unknown option")
        with self._lock:
            if self._state["running"]:
                raise BoxesError("it is still working on the last picture")
            self._stopped = False
            self._state = {"id": self._state["id"] + 1, "running": True, "line": "Starting…", "layout": None, "error": "", "unplaced": 0}
            job = self._state["id"]
        try:
            release = self._free_gpu()
        except BaseException:
            with self._lock:
                self._state["running"] = False
            raise
        threading.Thread(target=self._run, args=(python, folder.strip().strip('"'), image, tuple(omit), canvas, think, recheck, release), daemon=True).start()
        return job

    def stop(self):
        with self._lock:
            if not self._state["running"]:
                return
            self._stopped = True
            if self._proc:
                self._proc.kill()

    def _run(self, python, folder, image, omit, canvas, think, recheck, release):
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
            code, tail, unplaced = self._follow(cmd, folder)
            if self._stopped:
                error = "stopped"
            elif code == 0 and os.path.isfile(out):
                with open(out, encoding="utf-8") as f:
                    layout = json.load(f)
            else:
                said = [t for t in map(_plain, tail) if t]
                problem = [t for t in said if t.startswith("ERROR:")]
                error = (problem or said or [t.strip() for t in tail if t.strip()] or [f"LoRA Forge stopped (exit {code})"])[-1].removeprefix("ERROR:").strip()
        except Exception as e:
            error = f"{type(e).__name__}: {e}"
        finally:
            shutil.rmtree(work, ignore_errors=True)
            release()
            with self._lock:
                self._proc = None
                self._state.update(running=False, layout=layout, error=error, unplaced=unplaced)

    def _follow(self, cmd, folder):
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        with self._lock:
            if self._stopped:
                return 1, [], 0
            self._proc = subprocess.Popen(cmd, cwd=folder, env=clean_env(), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                          text=True, encoding="utf-8", errors="replace", creationflags=flags)
        tail, unplaced = deque(maxlen=40), 0
        for line in self._proc.stdout:
            tail.append(line)
            unplaced += UNPLACED in line
            said = _plain(line)
            if said:
                with self._lock:
                    self._state["line"] = said[:160]
        self._proc.stdout.close()
        return self._proc.wait(), list(tail), unplaced
