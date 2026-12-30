# MOSS Layout: working notes

This folder is part of a **public** repo. Before anything here is committed, pushed,
screenshotted or written up, check it for personal material.

## Public vs personal: always check

The owner uses this extension for personal prompts and keeps a personal character roster.
None of that belongs in public. On every change, check:

- **Screenshots and GIFs:** the Characters file dropdown must show `examples.jbcast`, and the
  editor must show an example character. Captions, Summary, Meta and Extra must hold neutral
  sample text written for the shot, never a prompt that was already on the page. Look at the
  finished image before saving it. An open dropdown lists every personal file name, so keep
  dropdowns closed in shots.
- **Example data:** `characters/examples.jbcast` holds made-up, neutral characters only (marked
  `"example": true`). Never copy a personal character into it.
- **Commits:** `git diff --cached --stat` before committing. A personal `.jbcast`, a saved
  layout, an exported prompt JSON or a test image must never be staged. Every `.jbcast` except
  `examples.jbcast` is gitignored; keep it that way.
- **Tests and docs:** sample prompts, character names and descriptions in tests, README,
  CHANGELOG and commit messages are generic and made up.
- **Upstream PRs and forum posts:** same rules. They are public too.

If something personal has already gone public, stop and tell the owner. Don't quietly rewrite history.

## Where things are

- `scripts/moss_layout.py`: the tab (`MOSS Layout`, DOM id `tab_moss-layout`) and the character routes `/moss_layout/characters/*`.
- `lib_moss_layout/characters.py`: the `.jbcast` store.
- `lib_moss_layout/scenes.py`: Save JSON / Load JSON read and write `JSONscenes/` (subfolders allowed, routes `/moss_layout/scenes/*`). The folder is gitignored (saved layouts are personal) except `JSONscenes/Templates/`, the panel templates, which ship; regenerate them with `python tools/make_panel_templates.py`, never by hand, and keep them free of personal content. Load JSON opens the real Windows Open dialog through `/moss_layout/scenes/pick`, which runs Tk's `askopenfilename` in a child process (Tk must own its thread) starting in `JSONscenes/` or the last scene's subfolder. The dialog shows on the PC running Forge, so it only suits local use.
- `scripts/moss_inpaint.py` + `lib_moss_layout/inpaint.py`: inpainting sends only the boxes under the mask (option `moss_inpaint_boxes`, on). It edits `p.prompts` in `before_process_batch`; `p.all_prompts` stays whole, so the saved picture keeps the full prompt. The cut-down prompts (LoRA tags still in) go in `p._ml_inpaint_prompts` for the fork's MOSS regional LoRA add-on. Only unpainted boxes are removed; the Summary, tags, Extra and any other text stay word for word (owner's decision 2026-12-28: dropping the Summary text lost style and trigger words). Don't filter them again. The layout's canvas size is not in the prompt, so the picture must have the layout's size.
- `javascript/main.js`: the whole UI; helpers in `editing.js`, `fields.js`, `characters.js`; `compile.js` / `decompile.js` turn a layout into the MOSS prompt and back.
- `lib_moss_layout/lora_forge.py` + `tools/lora_forge_run.py`: Boxes from picture / Recheck text (routes `/moss_layout/boxes`, option `moss_layout_lora_forge_dir`). The tool runs under LoRA Forge's own `.venv`, reads its describe model from its settings and runs its `scripts/moss_layout_run.py`, answering Who's who with `{}`, or, with `--who`, with what the page's Who's who window sends (`askWho` in main.js, route `/moss_layout/boxes/who`). A run waiting for names ends by itself when the page stops asking (`PAGE_GONE`). It relies on LoRA Forge's `read_describe_defaults`, `resolve_run_inputs`, `build_layout_args`, `layout_model_problem`, `canvas_size`, `number_unknowns` and the `WHO_IS_WHO` log line: if one is renamed there, this breaks. Forge's `queue_lock` is held for the whole run, so Generate waits; don't start a second GPU job without it.
- `lib_moss_layout/picture.py`: the layout prompt in a picture's infotext (route `POST /moss_layout/picture`, raw file as the body). An "Only masked" inpaint saves the patch's size, so the picture's own size is used there.
- Loading a reference image runs `startOver()` (main.js), which clears the layout except what `mlKeepForNewPicture` (characters.js) keeps for the Keep ticks. Every way in goes through `loadBackground`; the LoRA Forge inbox doesn't, it brings its own layout and keep flags. LoRA tags can also sit in the main caption, and trigger words can run straight into a sentence: keep both.
- Doing / Expression / Looking at on a character row are views of `item.caption`, never stored: `mlSplitCaption` / `mlJoinCaption` (characters.js). LoRA Forge writes the same wording (`face_line`, `gaze_lines`, `placement` in its `core/moss_layout.py`); change both together. Set a row's caption through its `showCaption()`.
- Hidden boxes: `item.hidden` (absent when shown). `buildJson(true)` / `shownItems()` / `itemNumber()` leave them out; Save JSON and the autosave keep them. Box numbers count shown boxes only, as the prompt does.
- Every resize goes through `resizeLayout()`, which scales the boxes; a typed size applies on change, not per digit. `mlPlacementClash` (editing.js) is the "words fight the box" check, refreshed by `recordHistory`.
- Every name is prefixed `ml` / `ml-` (CSS classes, `--ml-*` variables, localStorage keys, JS globals) so this runs beside Forge Neo's stock JSON Builder (`jb-`, `compilePrompt`). Keep new names prefixed.
- Fork-only hooks must stay optional: `window.forgeCanvasInstances`, `#txt2img_lora_folder_select`.
- `.ml-root button` outranks a bare `.ml-…` button class; scope new button rules under `.ml-root`.
- Forge links each extension's CSS/JS with the file's mtime from startup: after an edit, restart or hard-refresh (Ctrl+F5).
- Tests: `node tests/test_*_js.js` (`test_templates_js.js` loads every panel template), and `tests/test_characters.py` with Forge's venv python.
