"""Run by LoRA Forge's own Python (see lib_moss_layout/lora_forge.py): one picture through LoRA Forge's
MOSS Layout captioning, with the describe model picked in LoRA Forge's Setup."""

import argparse
import io
import os
import runpy
import sys


def main():
    p = argparse.ArgumentParser()
    p.add_argument("app")
    p.add_argument("image")
    p.add_argument("out")
    p.add_argument("--omit", default="")
    p.add_argument("--canvas", default="auto")
    p.add_argument("--think", action="store_true")
    p.add_argument("--recheck", default="")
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
    sys.stdin = io.StringIO("{}\n" * 100)  # "Who's who" asks who the people are: nobody is named here
    runpy.run_path(script, run_name="__main__")  # exits with the run's own code


if __name__ == "__main__":
    sys.exit(main())
