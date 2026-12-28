"""Run by LoRA Forge's own Python (see lib_moss_layout/lora_forge.py): one picture through LoRA Forge's
MOSS Layout captioning, with the describe model picked in LoRA Forge's Setup."""

import argparse
import io
import json
import os
import runpy
import sys


class WhoAnswers:
    """stdin for LoRA Forge's "Who's who" step. The page sends an unknown man or woman as {"unknown": kind};
    LoRA Forge numbers them ("another unknown man"), so two in one picture never share a name."""

    def __init__(self, stream, number_unknowns):
        self._stream, self._number = stream, number_unknowns

    def readline(self):
        line = self._stream.readline()
        if not line.strip().startswith("{"):
            return line
        picks = json.loads(line)
        unknown = [n for n in sorted(picks, key=int) if picks[n].get("unknown")]
        for n, name in zip(unknown, self._number([picks[n]["unknown"] for n in unknown])):
            picks[n] = {"abbr": "", "name": name, "description": "", "unknown": True}
        return json.dumps(picks, ensure_ascii=False) + "\n"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("app")
    p.add_argument("image")
    p.add_argument("out")
    p.add_argument("--omit", default="")
    p.add_argument("--canvas", default="auto")
    p.add_argument("--think", action="store_true")
    p.add_argument("--recheck", default="")
    p.add_argument("--who", action="store_true")
    a = p.parse_args()

    sys.path.insert(0, a.app)
    from core.describe_models import read_describe_defaults
    from core.joycaption import resolve_run_inputs
    from core.moss_layout_process import build_layout_args, layout_model_problem

    model, cache, _ = read_describe_defaults()
    problem = layout_model_problem(model)
    if problem:
        print(f"[Layout] ERROR: {problem}", flush=True)
        return 1
    run = resolve_run_inputs("", model)
    script = os.path.join(a.app, "scripts", "moss_layout_run.py")
    sys.argv = build_layout_args(script, a.image, a.out, model, cache or "", {k for k in a.omit.split(",") if k}, run["gguf_model"], run["gguf_mmproj"],
                                 run["llama_server"], a.think, a.recheck, a.canvas)
    if a.who:
        from PIL import Image

        from core.moss_layout import canvas_size
        from core.whos_who import number_unknowns

        with Image.open(a.image) as picture:
            print("CANVAS {} {}".format(*canvas_size(*picture.size)), flush=True)  # what the found boxes are measured in
        sys.stdin = WhoAnswers(sys.stdin, number_unknowns)
    else:
        sys.stdin = io.StringIO("{}\n" * 100)  # "Who's who" asks who the people are: nobody is named
    runpy.run_path(script, run_name="__main__")  # exits with the run's own code


if __name__ == "__main__":
    sys.exit(main())
