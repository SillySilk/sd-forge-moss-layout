"""Inpainting with a layout prompt: MOSS gets only the boxes under the mask, moved to fit the inpainted area.

The prompt boxes and the saved image keep the full prompt; the image also notes which boxes were used.
On / off: Settings -> MOSS Layout, or pin `moss_inpaint_boxes` to Quicksettings."""

import json
import logging
import os
import re

import numpy as np
from PIL import ImageOps

from lib_moss_layout.inpaint import global_tags, reduce_prompt, visible_region
from modules import scripts
from modules.processing import create_binary_mask
from modules.script_callbacks import on_ui_settings
from modules.shared import OptionInfo, opts

logger = logging.getLogger("moss_layout")
logger.setLevel(logging.INFO)
NOTE = "MOSS inpaint boxes"


def _settings():
    opts.add_option(
        "moss_inpaint_boxes",
        OptionInfo(
            True,
            "[MOSS] Inpaint: only boxes under mask",
            section=("moss_layout", "MOSS Layout"),
            category_id="sd",
        ).info("a layout prompt is cut down to the boxes you paint over; LoRAs outside the boxes stay"),
    )


on_ui_settings(_settings)


def _is_moss(p) -> bool:
    return type(p.sd_model).__name__ == "MOSSImage"


def _trigger_words(prompt: str) -> list[str]:
    """The trigger words saved with the LoRAs that sit outside the boxes."""
    import networks  # Forge's LoRA extension

    out = []
    for tag in global_tags(prompt):
        m = re.match(r"<lora:([^:>]+)", tag)
        name = m.group(1).strip() if m else ""
        lora = networks.available_networks.get(name) or networks.available_network_aliases.get(name)
        if lora is None:
            continue
        sidecar = os.path.splitext(lora.filename)[0] + ".json"
        if os.path.isfile(sidecar):
            with open(sidecar, encoding="utf-8") as f:
                out.append(str(json.load(f).get("activation text") or ""))
    return out


class MossInpaintBoxes(scripts.Script):
    def title(self):
        return "MOSS inpaint boxes"

    def show(self, is_img2img):
        return scripts.AlwaysVisible if is_img2img else False

    def ui(self, is_img2img):
        return []

    def before_process_init_images(self, p, pp, *args, **kwargs):
        p._ml_crop_region = pp["crop_region"]  # in mask pixels; None = whole picture

    def before_process_batch(self, p, *args, **kwargs):
        p.extra_generation_params.pop(NOTE, None)
        p._ml_inpaint_prompts = None
        if not opts.moss_inpaint_boxes or getattr(p, "image_mask", None) is None or not _is_moss(p):
            return

        picture = create_binary_mask(p.image_mask, round=p.mask_round)
        if p.inpainting_mask_invert:
            picture = ImageOps.invert(picture)
        mask = np.asarray(picture) > 127
        region = visible_region(picture.size, (p.width, p.height), p.resize_mode, getattr(p, "_ml_crop_region", None))

        notes, comments = [], []
        for i, prompt in enumerate(p.prompts):  # a copy of this batch's part of all_prompts, which stays whole
            r = reduce_prompt(prompt, mask, region, (p.width, p.height), _trigger_words(prompt))
            if r.status == "reduced":
                p.prompts[i] = r.prompt
                notes.append("+".join(str(n + 1) for n in r.used))
                comments.append(f"MOSS inpaint used box {', '.join(str(n + 1) for n in r.used)}")
                logger.info(f"MOSS inpaint boxes: {notes[-1]}")
                logger.debug(r.prompt)
            elif r.status == "no_box":
                comments.append("MOSS inpaint: the mask touches no box, so the full prompt was used")
        if notes:
            p._ml_inpaint_prompts = list(p.prompts)  # LoRA tags still in: read by the MOSS regional LoRA add-on
            p.extra_generation_params[NOTE] = " | ".join(dict.fromkeys(notes))
        for text in dict.fromkeys(comments):
            p.comment(text)
