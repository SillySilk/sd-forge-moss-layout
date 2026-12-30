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

## Inpaint only what you paint over

Inpainting puts MOSS's full detail into a small area, but the whole layout prompt used to go with it, so other parts of the
scene turned up in the patch. Now **the boxes you didn't paint are left out**. You don't touch the prompt: paint and press Generate.

- A box counts when it holds at least 20% of what you painted, or when you painted at least half of it. Paint across two boxes and both are used, each in its place.
- With **Only masked**, the boxes are moved and scaled to fit the zoomed-in area.
- Everything outside the boxes stays word for word: the Summary caption, **Meta**, Extra and their LoRAs. A box that is left out takes its own LoRA with it.
- The Summary caption is always sent, so things it names can still turn up in the patch. Describe them in their boxes instead to keep them out.
- The picture keeps the full prompt, plus a note such as `MOSS inpaint boxes: 1`. If the mask touches no box, the full prompt is used and a message says so.
- On by default. Switch: **Settings → MOSS Layout**, or add `moss_inpaint_boxes` to Quicksettings to have it in the top row.
- The picture must still have the layout's size and framing. After an upscale or a crop the boxes no longer line up.
- A box that covers the whole scene always counts, so keep its description general.

## Boxes from a picture (needs LoRA Forge)

Put a picture under the boxes and press **Boxes from picture** (in **Image & Files**). The people, objects and text in it are
found, boxed and described, and the main caption is written, ready to edit. Undo brings the old layout back.

**This needs a second program:** [LoRA Forge](https://github.com/SillySilk/LoraForge), installed on the same PC, with a describe
model picked in its Setup. Its box captioning does the work, in the background; you don't have to open it. Then set its folder in
**Settings → MOSS Layout → LoRA Forge folder**. Everything else in MOSS Layout works without it.

- **Leave out** style, color, lighting, background, text or physical features, for when a LoRA should decide them.
- **Picture is** Auto, Single, Panels or Collage. **Think first** is slower and more careful.
- **Recheck text** reads the writing in the picture again and fixes only the text boxes.
- Your LoRA and its trigger words stay, and so does the size you set. **Keep** (above) decides about characters and the boxes you drew.
- Forge unloads its picture model first to make room, so the next image starts slower. If you press Generate meanwhile, it waits its turn.
- **Ask who the people are** (on by default): once it has found the people, it shows them numbered on the picture. Pick a character
  list and say who each one is. Named people go by their initials in their boxes and bring their saved description and tags; anyone
  left Unknown is described from the picture. It never guesses a name. While it waits, Generate waits too.

## What it adds over the built-in JSON Builder

- **Tags** for each box (a MOSS field, see below).
- **Add box** row under the Send buttons: **+ Char** (pick who from the open character list), **+ Object**, **+ Text**.
- **Characters:** save a character once (abbreviation, full name, description, optional tags) in a
  `.jbcast` file. The **Cast** tab shows them as cards: **+ Box**, **Into box** (the selected one), **Caption**, **Edit**;
  **All cast → main caption** adds everyone's line at once.
- **Image & Files** opens as a column left of the canvas and is gone when closed: reference image, boxes from a picture, scenes, prompts and size. Its button is under the canvas.
- **Editing:** undo / redo of boxes, size and Summary (Ctrl+Z, Ctrl+Y), Delete / arrows / Ctrl+D on the selected box, resize from any side
  (Shift keeps the shape), snapping with guide lines (Alt for free movement), a width/height swap.
- **The layout follows the size:** change the width, height or shape and the boxes move and scale with the picture.
- **Hide a box** without deleting it (**Hide** in the list, or the crossed-out eye on the box). It stays in the layout and in Save JSON but is left out of the prompt, so you can try a scene with and without something.
- **Doing, Expression, Looking at:** a character box in the list has these three fields. They are written into its caption as
  "Expression: ..." and "Looking at ...", and a caption that already has them is split into the fields. **Looking at** suggests the
  other characters by their initials. The box on the canvas shows the whole caption.
- **A warning when words fight the box:** "on the left" in the caption of a box on the right gets a ⚠, because MOSS may follow the words. It only warns; you can still send.
- **Size follows txt2img** until you set one by hand; a marker says which, and **Follow txt2img** resumes.
- **A new picture starts clean:** the old picture's boxes and captions go, in one undo step. **Keep** (in **Image & Files**) says what stays:
  **LoRA** (tags, trigger words, Extra) and **Characters** (their lines, and their boxes with only initials and tags) are on by default,
  **My boxes** (the boxes you drew, whole) is off.
- **Reference image** under the boxes: load a file, drop or paste (Ctrl+V) one onto the canvas, or take txt2img's finished image or img2img's input image (img2img's result if its input is empty; reading the input needs a Forge build that supports it, see Notes).
- **Send to MOSS Layout** button under finished pictures in txt2img and img2img, beside the other send buttons: the picture becomes the reference image here.
- **+ LoRA** picker for Extra. A LoRA's trigger words go on the first line of the main caption.
- **Send to txt2img + depth** turns the reference image into a depth map and puts it in txt2img as the ImageStitch reference,
  with the MOSS depth control LoRA added to the prompt. The picture's shapes, poses and placement stay; the look comes from your
  captions. It replaces the pictures in ImageStitch. Needs `moss_image_sft_depth_control_lora.safetensors` in your LoRA folder and
  `depth_anything_v2_vitl.safetensors` in `models/ControlNetPreprocessor/depth_anything_v2`.
- **Open the layout saved in a picture:** **From a picture** (under Prompts) brings back the boxes, Summary and size of a picture you made earlier. Drop such a picture on the canvas as a reference image and it offers the same.
- **Load the prompt** that is in txt2img back into the editor; **autosave** keeps the last session in the browser.
- **Receives layouts from LoRA Forge:** its Caption tab can send a layout (and the picture under it) straight into this tab. The layout is saved under `JSONscenes/LoRA Forge/` and replaces whatever is in the editor (undo brings the old one back). Tick **My boxes** under **Keep** to keep the boxes you drew yourself: each send then replaces only the last send's boxes, which are tagged *sent* in the box list. Use it to hold a title or a main character in place while the rest changes. Duplicating a sent box makes the copy yours. LoRA Forge's own **Keep LoRA** and **Keep characters** switches leave the loaded LoRA (Extra and its trigger words) and the loaded characters (their caption lines and boxes) in place.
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
- Tests: `node tests/<file>.js` for each JS test, and `python tests/<file>.py` for each Python test (use Forge's own Python).

## Credits

- **[Haoming02/sd-webui-forge-classic](https://github.com/Haoming02/sd-webui-forge-classic)** (Forge Neo):
  the original JSON Builder this is built on.
- **[eduardoabreu81/sd-regional-boxes-neo](https://github.com/eduardoabreu81/sd-regional-boxes-neo)**:
  the idea for undo / redo, keyboard shortcuts on the selected box, and resize handles on every
  side came from comparing with this extension. Ideas only; its code was not copied.
- **[DenOfEquity/ersatzForge](https://github.com/DenOfEquity/ersatzForge)**: the idea for a
  one-click width/height swap button. Ideas only; no code was copied.

- **[Rexoplanets/layout-studio-moss-image](https://github.com/Rexoplanets/layout-studio-moss-image)**: the ideas for
  opening a layout from a picture and switching a box off, and the finding that place words in a caption beat the box.
  Ideas only; no code was copied.
- Boxes that scale with the size came from comparing with the current JSON Builder and Regional Boxes. Ideas only.

## License

AGPL-3.0, the same as Forge Neo. See `LICENSE`.
