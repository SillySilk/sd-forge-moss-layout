# depth maps for "Send to txt2img + depth": the reference image in, a grey near/far map out.
# Runs on the CPU (a few seconds), so it never takes video memory from the loaded model.
import base64
import binascii
import io
import os
import re

from PIL import Image, ImageOps

DEPTH_LORA = "moss_image_sft_depth_control_lora"
MODEL_FILE = "depth_anything_v2_vitl.safetensors"
MAX_IMAGE_CHARS = 80 * 1024 * 1024
DATA_URL_RE = re.compile(r"data:image/[a-z0-9.+-]+;base64,", re.I)


class DepthError(Exception):
    """Something the user can fix; the message is shown to them."""


def read_image(data_url: str) -> Image.Image:
    match = DATA_URL_RE.match(data_url or "")
    if not match or len(data_url) > MAX_IMAGE_CHARS:
        raise DepthError("the reference image is missing or too large")
    try:
        image = Image.open(io.BytesIO(base64.b64decode(data_url[match.end():])))
        return ImageOps.exif_transpose(image).convert("RGB")  # upright, as the browser shows it
    except (binascii.Error, OSError, ValueError) as e:
        raise DepthError("the reference image could not be read") from e


def png_data_url(image: Image.Image) -> str:
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def depth_map(image: Image.Image, model_path: str) -> Image.Image:
    """The picture's depth in grey, near is white, at the picture's own size."""
    if not os.path.isfile(model_path):
        raise DepthError(f"the depth model is missing. Put {MODEL_FILE} (huggingface.co/MackinationsAi/Depth-Anything-V2_Safetensors) in {os.path.dirname(model_path)}")
    try:
        from depth_anything_v2.dpt import DepthAnythingV2
    except ImportError as e:
        raise DepthError("the depth_anything_v2 package is missing; Forge's built-in forge_legacy_preprocessors extension installs it") from e

    import numpy as np
    import torch
    from safetensors.torch import load_file

    # loaded for each map and let go after: it takes about 3 seconds and over 1 GB of memory
    model = DepthAnythingV2(encoder="vitl", features=256, out_channels=[256, 512, 1024, 1024])
    model.load_state_dict(load_file(model_path))
    model.eval()

    w, h = image.size
    scale = 518 / min(w, h)  # the model's own size: short side 518, sides in steps of 14
    size = tuple(max(14, round(side * scale / 14) * 14) for side in (w, h))
    pixels = np.asarray(image.resize(size, Image.BICUBIC), dtype=np.float32) / 255.0
    pixels = (pixels - np.array([0.485, 0.456, 0.406], np.float32)) / np.array([0.229, 0.224, 0.225], np.float32)
    x = torch.from_numpy(pixels).permute(2, 0, 1).unsqueeze(0)

    with torch.inference_mode():
        depth = model(x)
        depth = torch.nn.functional.interpolate(depth[None], (h, w), mode="bilinear", align_corners=False)[0, 0]
        low, high = depth.min(), depth.max()
        depth = (depth - low) / (high - low).clamp(min=1e-6) * 255.0
    return Image.fromarray(depth.numpy().astype(np.uint8)).convert("RGB")
