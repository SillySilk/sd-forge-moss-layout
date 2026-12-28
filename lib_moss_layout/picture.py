"""The layout prompt saved in a picture made by Forge, read from its generation details."""

import re

_SIZE = re.compile(r"(?:^|, )Size: (\d+)x(\d+)(?=,|$)")


def layout_prompt(info: str | None, image_size: tuple[int, int]) -> dict | None:
    """{prompt, width, height} from a picture's details, or None when its prompt is not a layout.

    The size is the one the layout was made at, which an upscaled picture no longer has. An
    "Only masked" inpaint saves the size of the zoomed-in patch, so there the picture's own size counts.
    """
    lines = (info or "").strip().split("\n")
    steps = next((i for i in range(len(lines) - 1, -1, -1) if lines[i].startswith("Steps: ")), None)
    details = lines[steps] if steps is not None else ""
    body = lines[:steps]
    negative = next((i for i, line in enumerate(body) if line.startswith("Negative prompt:")), None)
    prompt = "\n".join(body[:negative]).strip()
    if "{" not in prompt or '"bbox_coord_space"' not in prompt:
        return None
    width, height = image_size
    size = _SIZE.search(details)
    if size and "Inpaint area: Only masked" not in details:
        width, height = int(size[1]), int(size[2])
    return {"prompt": prompt, "width": width, "height": height}
