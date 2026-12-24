# MOSS Layout

A layout editor for **MOSS-Image** in [Forge Neo](https://github.com/Haoming02/sd-webui-forge-classic/tree/neo).
Draw boxes on a canvas, describe each one, and send the finished layout prompt to txt2img or img2img.

It grew out of Forge Neo's built-in **JSON Builder** and runs in its own **MOSS Layout** tab, so the two can sit side by side.

![The MOSS Layout tab](docs/images/panel.png)

## Install

1. In Forge Neo open **Extensions → Install from URL**.
2. Paste `https://github.com/SillySilk/sd-forge-moss-layout` and press **Install**.
3. Restart Forge (close it and start it again).

Updates: **Extensions → Installed → Check for updates**.

## What it adds over the built-in JSON Builder

- **Tags** for each box (a MOSS field, see below).
- **Add box** row under the Send buttons: **+ Char** (pick who from the open character list), **+ Object**, **+ Text**.
- **Characters:** save a character once (abbreviation, full name, description, optional tags) in a
  `.jbcast` file. The **Cast** tab shows them as cards: **+ Box**, **Into box** (the selected one), **Caption**, **Edit**;
  **All cast → main caption** adds everyone's line at once.
- **Image & Files** drawer under the canvas: reference image, size, scenes and prompts. Click its bar to open or close it.
- **Editing:** undo / redo of boxes, size and Summary (Ctrl+Z, Ctrl+Y), Delete / arrows / Ctrl+D on the selected box, resize from any side
  (Shift keeps the shape), snapping with guide lines (Alt for free movement), a width/height swap.
- **Size follows txt2img** until you set one by hand; a marker says which, and **Follow txt2img** resumes.
- **Reference image** under the boxes: load a file, drop or paste (Ctrl+V) one onto the canvas, or take txt2img's finished image or img2img's input image (img2img's result if its input is empty; reading the input needs a Forge build that supports it, see Notes).
- **+ LoRA** picker for Extra. A LoRA's trigger words go on the first line of the main caption.
- **Send to txt2img + depth** turns the reference image into a depth map and puts it in txt2img as the ImageStitch reference,
  with the MOSS depth control LoRA added to the prompt. The picture's shapes, poses and placement stay; the look comes from your
  captions. It replaces the pictures in ImageStitch. Needs `moss_image_sft_depth_control_lora.safetensors` in your LoRA folder and
  `depth_anything_v2_vitl.safetensors` in `models/ControlNetPreprocessor/depth_anything_v2`.
- **Load the prompt** that is in txt2img back into the editor; **autosave** keeps the last session in the browser.
- **Receives layouts from LoRA Forge:** its Caption tab can send a layout (and the picture under it) straight into this tab. The layout is saved under `JSONscenes/LoRA Forge/` and replaces whatever is in the editor (undo brings the old one back). Tick **Keep my boxes when LoRA Forge sends** (under Scenes) to keep the boxes you drew yourself: each send then replaces only the last send's boxes, which are tagged *sent* in the box list. Use it to hold a title or a main character in place while the rest changes. Duplicating a sent box makes the copy yours. LoRA Forge's own **Keep LoRA** and **Keep characters** switches leave the loaded LoRA (Extra and its trigger words) and the loaded characters (their caption lines and boxes) in place.
- **Save JSON / Load JSON** keep layouts in the extension's `JSONscenes/` folder (subfolders allowed); Load opens the Windows Open dialog there.
- **Panel templates:** `JSONscenes/Templates/` has 15 multi-panel page layouts (2 to 5 panels) and 12 dreamy collage layouts (3 to 6 vignettes with soft, cloud-edged openings in mist and light). Each names its boxes and says where they sit; fill in the `[FILL IN ...]` parts.
- A **Thing-o-Matic** look: night blue with sunset accents and one red Send button. The side panel keeps Summary open and puts Boxes / Cast in tabs.

## MOSS-Image fields it writes

| Field | Where | What it does (same-seed test on MOSS) |
|---|---|---|
| `caption` | Summary, each box | The description. |
| `meta` | Summary | Medium / genre words, e.g. `watercolor illustration`. Strong. |
| `canvas` | Summary | `single`, `multi_panel` or `collage`. |
| `tags` | Each box | Up to 16 keywords. Strong. Each box still needs a caption to send. |
| `text` | Text boxes | The exact words to draw. |

## Your characters stay private

Character files live in `characters/`. Only `examples.jbcast` ships with the extension; every other `.jbcast`
is ignored by git, so updating never overwrites or uploads your own. Deleted files go to `characters/deleted/`.
Saved layouts in `JSONscenes/` are ignored the same way; only `JSONscenes/Templates/` ships.

## Notes

- Needs a Forge Neo with MOSS-Image support (2.31 or later).
- Two extras need additions that stock Forge Neo does not have, and switch themselves off there:
  reading img2img's input image in **From img2img** and putting the reference image into img2img on **Send to img2img** (both need
  `window.forgeCanvasInstances`), and the LoRA folder selector.
- The panel's fonts (Pirata One, Special Elite, Crimson Pro) load from Google Fonts; offline it falls back to system fonts.
- Tests: `node tests/<file>.js` for each JS test, and `python tests/test_characters.py`.

## Credits

- **[Haoming02/sd-webui-forge-classic](https://github.com/Haoming02/sd-webui-forge-classic)** (Forge Neo):
  the original JSON Builder this is built on.
- **[eduardoabreu81/sd-regional-boxes-neo](https://github.com/eduardoabreu81/sd-regional-boxes-neo)**:
  the idea for undo / redo, keyboard shortcuts on the selected box, and resize handles on every
  side came from comparing with this extension. Ideas only; its code was not copied.
- **[DenOfEquity/ersatzForge](https://github.com/DenOfEquity/ersatzForge)**: the idea for a
  one-click width/height swap button. Ideas only; no code was copied.

## License

AGPL-3.0, the same as Forge Neo. See `LICENSE`.
