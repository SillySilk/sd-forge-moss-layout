onUiLoaded(() => {
    const tab = document.getElementById("tab_moss-layout");

    const t2i_prompt = document.getElementById("txt2img_prompt").querySelector("textarea");
    const t2i_width = document.getElementById("txt2img_width").querySelector("input");
    const t2i_height = document.getElementById("txt2img_height").querySelector("input");

    const i2i_prompt = document.getElementById("img2img_prompt").querySelector("textarea");
    const i2i_width = document.getElementById("img2img_width").querySelector("input");
    const i2i_height = document.getElementById("img2img_height").querySelector("input");

    const LABELS = ["object", "character", "text"];
    const CANVAS_TYPES = ["single", "multi_panel", "collage"];
    const ASPECT_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];
    const MP_PIXELS = 1024 * 1024;

    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const round16 = (v) => Math.max(16, Math.round(v / 16) * 16);

    let idCounter = 0;

    const state = {
        width: 1024,
        height: 1024,
        summary: { caption: "", meta: "", extra: "", canvas: "single" },
        items: [],
    };

    const listRefs = new Map();
    const openFields = new Set(); // "<item id>:tags" editors the user opened
    const canvasRefs = new Map();
    // on-screen stacking of canvas boxes, back to front. Only the display
    // changes; state.items keeps its order, since item numbers matter in the prompt.
    let stackOrder = [];
    // undo/redo over the boxes (javascript/editing.js) and the selected box
    const undoHistory = new MlHistory(100);
    let restoring = false;
    let selectedId = null;

    // the resolution is part of each step: undoing a box change made by a resize must also undo the resize.
    // So is the Summary: undoing a load, or a layout another app sent, brings the whole old layout back
    function itemsSnapshot() {
        return JSON.stringify({ width: state.width, height: state.height, summary: state.summary, items: state.items });
    }

    function recordHistory(key = null) {
        saveLayout();
        showClashes();
        if (restoring) return;
        undoHistory.commit(itemsSnapshot(), key);
        updateUndoButtons();
    }

    // the layout is kept in the browser, so a page refresh doesn't lose it
    const LAYOUT_KEY = "ml-layout";
    let saveTimer = null;
    function saveLayout() {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            if (mlBlankLayout(state)) return; // the builder opens blank; that must not wipe the last session
            const items = state.items.map(({ label, caption, text, tags, bbox, sent, hidden }) => ({ label, caption, text, tags, bbox, sent, hidden }));
            storeSet(LAYOUT_KEY, JSON.stringify({ width: state.width, height: state.height, summary: state.summary, items }));
        }, 300);
    }

    const MIN_ZOOM = 0.25;
    const MAX_ZOOM = 8;
    const view = { scale: 1, panX: 0, panY: 0 };

    function h(tag, attrs = {}, children = []) {
        const el = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) {
            if (k === "class") el.className = v;
            else if (k === "style") Object.assign(el.style, v);
            else if (k === "dataset") Object.assign(el.dataset, v);
            else if (k === "value" || k === "checked") el[k] = v;
            else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
            else el.setAttribute(k, v);
        }
        for (const c of [].concat(children)) {
            if (c === null || c === undefined) continue;
            el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
        }
        return el;
    }

    // ----- tag editor (lists cleaned by fields.js) -----

    // chips with a remove button, and a field where Enter or "," adds what was typed
    function chipEditor(initial, onChange) {
        let cur = initial.slice();
        const input = h("input", { type: "text", class: "ml-chip-input", placeholder: "add tag…", "aria-label": "Add a tag" });
        const el = h("div", { class: "ml-chips" });
        function render() {
            el.textContent = "";
            for (const tag of cur) {
                const x = h("button", { type: "button", class: "ml-chip-x", "aria-label": `Remove ${tag}` }, ["✕"]);
                x.addEventListener("click", () => {
                    cur = cur.filter((t) => t !== tag);
                    render();
                    onChange(cur.slice());
                });
                el.appendChild(h("span", { class: "ml-chip" }, [tag, x]));
            }
            el.appendChild(input);
        }
        // keepFocus: only when typing (Enter / ","); a blur commit must let the focus go where the user clicked
        function commit(keepFocus) {
            const next = mlMergeList(cur, mlParseTags(input.value), ML_MAX_TAGS);
            input.value = "";
            if (next.length === cur.length) return;
            cur = next;
            render();
            if (keepFocus) input.focus();
            onChange(cur.slice());
        }
        input.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter" || ev.key === ",") {
                ev.preventDefault();
                commit(true);
            }
        });
        input.addEventListener("blur", () => input.value.trim() && commit(false));
        render();
        // set() also drops half-typed text, so it can't be saved onto the next character
        return { el, get: () => cur.slice(), set: (list) => ((cur = list.slice()), (input.value = ""), render()) };
    }

    const growables = new Set();

    function autoGrow(el) {
        if (el?.tagName !== "TEXTAREA") return;
        el.style.height = "auto";
        const cs = getComputedStyle(el);
        const borders = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
        el.style.height = `${el.scrollHeight + borders}px`;
    }

    const growObserver = new ResizeObserver(() => growables.forEach(autoGrow));

    function addGrowable(el) {
        if (growables.has(el)) return;
        growables.add(el);
        growObserver.observe(el);
        requestAnimationFrame(() => autoGrow(el));
    }

    function pruneGrowables() {
        for (const el of growables) {
            if (el.isConnected) continue;
            growObserver.unobserve(el);
            growables.delete(el);
        }
    }

    function defaultBbox() {
        const m = Math.round(Math.min(state.width, state.height) * 0.1);
        const s = Math.round(Math.min(state.width, state.height) * 0.3);
        return [m, m, m + s, m + s];
    }

    function newItem() {
        return { id: ++idCounter, label: "character", caption: "", text: "", tags: [], bbox: defaultBbox() }; // was "object"; + tags
    }

    state.items.push(newItem());

    // a hidden box stays in the list but is off the canvas and out of the prompt, which counts only the others
    const shownItems = () => state.items.filter((it) => !it.hidden);
    const itemNumber = (item) => shownItems().indexOf(item) + 1;

    function setHidden(item, hidden) {
        if (hidden) item.hidden = true;
        else delete item.hidden;
        if (hidden && selectedId === item.id) selectedId = null;
        renderAll();
    }

    // boxes whose words say one place while the box is in another (editing.js)
    function showClashes() {
        for (const item of state.items) {
            const clash = mlPlacementClash(item.caption, item.bbox, state.width, state.height);
            const text = clash ? `Says \u201C${clash.said}\u201D, but the box is ${clash.where}. MOSS may follow the words.` : "";
            const row = listRefs.get(item.id);
            if (row) row.clash.textContent = text;
            const box = canvasRefs.get(item.id);
            if (box) {
                box.clash.title = text;
                box.clash.classList.toggle("ml-hidden", !clash);
            }
        }
    }

    // ----- canvas -----

    const canvasSection = h("div", { class: "ml-canvas" });
    const stage = h("div", { class: "ml-stage" });

    // ----- side panel -----

    const widthInput = h("input", { type: "number", class: "ml-width", min: "16", step: "16", value: state.width });
    const heightInput = h("input", { type: "number", class: "ml-height", min: "16", step: "16", value: state.height });
    const mpInput = h("input", { type: "number", class: "ml-mp", min: "0.1", step: "0.1", value: "1" });
    const arSelect = h(
        "select",
        { class: "ml-ar" },
        ASPECT_RATIOS.map((r) => h("option", { value: r }, [r])),
    );
    const setResBtn = h("button", { type: "button", class: "ml-set-res" }, ["Set Resolution"]);
    const swapResBtn = h("button", { type: "button", class: "ml-swap-res", title: "Swap width and height" }, ["\u21C4"]);

    // the size follows txt2img until it is set here; the marker says which, the button resumes following
    const followMark = h("span", { class: "ml-follow", role: "status" });
    const followBtn = h("button", { type: "button", class: "ml-follow-btn", title: "Take txt2img's size again and keep following it" }, ["Follow txt2img"]);
    const resolutionRows = [
        h("div", { class: "ml-row ml-res-row" }, [h("label", {}, ["W"]), widthInput, swapResBtn, h("label", {}, ["H"]), heightInput, followMark, followBtn]),
        h("div", { class: "ml-row ml-res-row" }, [h("label", {}, ["MP"]), mpInput, h("label", {}, ["AR"]), arSelect, setResBtn]),
    ];

    const sumCaption = h("textarea", { class: "ml-sum-caption", placeholder: "global caption", rows: "1" });
    const sumMeta = h("input", { type: "text", class: "ml-sum-meta", placeholder: "meta tags (comma separated)" });
    const sumExtra = h("textarea", { class: "ml-sum-extra", placeholder: "e.g. LoRA", rows: "3" }); // 3-line box, was a one-line input
    const loraBtn = h("button", { type: "button", class: "ml-lora-btn", title: "Pick a LoRA" }, ["+ LoRA"]);
    const canvasRadioInputs = [];
    const canvasRadios = CANVAS_TYPES.map((t) => {
        const id = `ml-canvas-${t}`;
        const radio = h("input", { type: "radio", name: "ml-canvas", value: t, id, checked: state.summary.canvas === t });
        radio.addEventListener("change", () => {
            if (radio.checked) state.summary.canvas = t;
            recordHistory();
        });
        canvasRadioInputs.push(radio);
        return h("label", { class: "ml-radio", for: id }, [radio, t]);
    });

    const summarySection = h("div", { class: "ml-section ml-sec-summary" }, [ // ml-sec-* = section tint
        h("div", { class: "ml-section-title" }, ["Summary"]),
        h("div", { class: "ml-row" }, canvasRadios),
        h("label", { class: "ml-fld-label", for: "ml-sum-caption" }, ["Caption"]),
        sumCaption,
        // Meta and Extra on their own rows (Extra is ~3x wider), plus a LoRA picker
        h("label", { class: "ml-fld-label", for: "ml-sum-meta" }, ["Meta · medium"]),
        sumMeta,
        h("label", { class: "ml-fld-label", for: "ml-sum-extra" }, ["Extra"]),
        h("div", { class: "ml-row ml-extra-row" }, [sumExtra, loraBtn]),
    ]);
    sumCaption.id = "ml-sum-caption";
    sumMeta.id = "ml-sum-meta";
    sumExtra.id = "ml-sum-extra";

    const clearBtn = h("button", { type: "button", class: "ml-clear" }, ["Clear All"]);
    const listEl = h("div", { class: "ml-list" });
    // undo / redo for the boxes
    const undoBtn = h("button", { type: "button", class: "ml-undo", title: "Undo (Ctrl+Z)", "aria-label": "Undo", disabled: "" }, ["↶"]);
    const redoBtn = h("button", { type: "button", class: "ml-redo", title: "Redo (Ctrl+Y)", "aria-label": "Redo", disabled: "" }, ["↷"]);
    // the builder opens blank; this brings back the layout saved before the page loaded
    const restoreBtn = h("button", { type: "button", class: "ml-restore", title: "Bring back the layout from your last session", disabled: "" }, ["Restore last session"]);

    // the go buttons, large
    const sendT2I = h("button", { type: "button", class: "ml-send-t2i" }, ["Send to txt2img"]);
    const sendI2I = h("button", { type: "button", class: "ml-send-i2i" }, ["Send to img2img"]);
    const sendDepth = h("button", { type: "button", class: "ml-send-depth", disabled: "", title: "Needs a reference image (Image & Files). Makes a depth map of it, so txt2img keeps its shapes, poses and placement with a new look" }, ["Send to txt2img + depth"]);
    const submitSection = h("div", { class: "ml-section ml-submit" }, [sendT2I, sendI2I, sendDepth]);
    const sendMsg = h("div", { class: "ml-char-msg ml-send-msg" }); // depth progress, or why it failed

    // one small row under the go buttons: a new box of each type, and undo / redo
    const addCharBtn = h("button", { type: "button", class: "ml-add-char", title: "New character box: pick who goes in it", "aria-haspopup": "true", "aria-expanded": "false" }, ["+ Char ▾"]);
    const addObjBtn = h("button", { type: "button", class: "ml-add-obj", title: "New object box" }, ["+ Object"]);
    const addTextBtn = h("button", { type: "button", class: "ml-add-text", title: "New text box" }, ["+ Text"]);
    const charPickMenu = h("div", { class: "ml-char-pick ml-hidden", role: "menu" });
    const addBar = h("div", { class: "ml-addbar" }, [h("span", { class: "ml-addbar-label" }, ["Add box"]), addCharBtn, addObjBtn, addTextBtn, undoBtn, redoBtn, charPickMenu]);

    // ----- save / load -----

    const loadPromptBtn = h("button", { type: "button", class: "ml-load-prompt" }, ["Load Prompt"]);
    // edit the prompt that is in txt2img now (e.g. one sent from here earlier)
    const fromT2IPromptBtn = h("button", { type: "button", class: "ml-from-t2i-prompt", title: "Load txt2img's current prompt and size back into the builder" }, ["From txt2img"]);
    // a picture made from a layout carries it in its saved details
    const fromPictureBtn = h("button", { type: "button", class: "ml-from-picture", title: "Pick a picture you made earlier and bring back the layout saved in it" }, ["From a picture"]);
    const pictureInput = h("input", { type: "file", accept: "image/*", class: "ml-file" });
    pictureInput.style.display = "none";
    const promptMsg = h("div", { class: "ml-char-msg ml-prompt-msg" }); // why a load failed
    const saveJsonBtn = h("button", { type: "button", class: "ml-save-json" }, ["Save JSON"]);
    const loadJsonBtn = h("button", { type: "button", class: "ml-load-json" }, ["Load JSON"]);
    // what stays when a new picture is loaded, or its boxes are made
    const keepLoraInput = h("input", { type: "checkbox" });
    const keepCharsInput = h("input", { type: "checkbox" });
    const keepMineInput = h("input", { type: "checkbox" });
    const keepRow = h("div", { class: "ml-row ml-boxes-opts" }, [
        h("span", { class: "ml-fld-label", title: "Loading a picture clears the old boxes and captions. Ticked things stay. Undo brings the rest back" }, ["Keep"]),
        h("label", { title: "The LoRA tags, its trigger words and Extra stay when a new picture is loaded" }, [keepLoraInput, "LoRA"]),
        h("label", { title: "Loaded characters stay when a new picture is loaded or boxed: their lines in the main caption, and their boxes with just their initials and tags" }, [keepCharsInput, "Characters"]),
        h("label", { title: "Boxes you drew here stay as they are when a new picture is loaded, when Boxes from picture runs and when LoRA Forge sends a layout, so a title stays put" }, [keepMineInput, "My boxes"]),
    ]);
    const loadImageBtn = h("button", { type: "button", class: "ml-load-image", title: "Trace boxes over an image; takes its resolution" }, ["Load Image"]);
    const clearImageBtn = h("button", { type: "button", class: "ml-clear-image", disabled: "" }, ["Clear Image"]);
    const fromT2IBtn = h("button", { type: "button", class: "ml-from-t2i", title: "Use txt2img's finished image (the selected one, else the latest) as the reference image" }, ["From txt2img"]);
    const fromI2IBtn = h("button", { type: "button", class: "ml-from-i2i", title: "Use img2img's input image (the left one) as the reference image; if it is empty, img2img's result" }, ["From img2img"]);
    // LoRA Forge, installed on this PC, finds and describes what is in the reference image
    const boxesBtn = h("button", { type: "button", class: "ml-boxes-make", disabled: "", title: "Needs a reference image and the LoRA Forge app. Finds the people, objects and text in the picture, boxes them and describes them. Your loaded LoRA stays; undo brings the old layout back" }, ["Boxes from picture"]);
    const recheckBtn = h("button", { type: "button", class: "ml-boxes-recheck", disabled: "", title: "Read the writing in the picture again, close up, and fix the text boxes. Everything else stays" }, ["Recheck text"]);
    const boxesStop = h("button", { type: "button", class: "ml-boxes-stop ml-hidden" }, ["Stop"]);
    const omitInputs = [["style", "Style"], ["color", "Color"], ["lighting", "Lighting"], ["background", "Background"], ["text", "Text"], ["characters", "Physical features"]].map(([value, label]) => {
        const input = h("input", { type: "checkbox", value });
        return { input, el: h("label", {}, [input, label]) };
    });
    const boxesCanvas = h("select", { class: "ml-boxes-canvas", title: "Auto looks at the picture first and decides" }, [["auto", "Auto"], ["single", "Single"], ["multi_panel", "Panels"], ["collage", "Collage"]].map(([value, label]) => h("option", { value }, [label])));
    const boxesThink = h("input", { type: "checkbox" });
    const boxesWho = h("input", { type: "checkbox" });
    const boxesMsg = h("div", { class: "ml-char-msg ml-boxes-msg", role: "status" });
    const imageOpacity = h("input", { type: "range", class: "ml-image-opacity", min: "0", max: "100", step: "1", value: "100", disabled: "", title: "Image opacity (preview only)" });

    const dialogInput = h("textarea", { class: "ml-dialog-input", placeholder: "Compiled Prompt or Layout Draft", spellcheck: "false" });
    const dialogWidth = h("input", { type: "number", min: "16", step: "16", class: "ml-dialog-width" });
    const dialogHeight = h("input", { type: "number", min: "16", step: "16", class: "ml-dialog-height" });
    const dialogClose = h("button", { type: "button", class: "ml-dialog-close", title: "Close" }, ["×"]);
    const dialogLoad = h("button", { type: "button", class: "ml-dialog-load" }, ["Load"]);
    const modal = h("div", { class: "ml-modal ml-hidden" }, [
        h("div", { class: "ml-dialog" }, [
            dialogClose,
            h("div", { class: "ml-dialog-body" }, [dialogInput, h("div", { class: "ml-dialog-dims" }, [h("label", {}, ["Width"]), dialogWidth, h("label", {}, ["Height"]), dialogHeight])]),
            dialogLoad,
        ]),
    ]);

    const imageInput = h("input", { type: "file", accept: "image/*", class: "ml-file" });
    imageInput.style.display = "none";

    // ----- characters -----
    // saved characters live in .jbcast files on the server (scripts/moss_layout.py); the Cast tab shows
    // the open file as cards. A box names a character by "(ABBR)"; the Summary caption says who that is.

    const CHAR_API = "/moss_layout/characters";
    const charFileSelect = h("select", { class: "ml-char-file", title: "Character file", "aria-label": "Character file" });
    const charNewFileBtn = h("button", { type: "button", class: "ml-char-new" }, ["New file"]);
    const charImportBtn = h("button", { type: "button", class: "ml-char-import", title: "Copy a .jbcast file into the character folder" }, ["Import…"]);
    const charImportInput = h("input", { type: "file", accept: ".jbcast", class: "ml-file" });
    charImportInput.style.display = "none";
    // delete the selected character file (moved to characters/deleted/); examples can't be deleted
    const charFileTrash = h("button", { type: "button", class: "ml-char-file-trash", title: "Delete this character file", "aria-label": "Delete this character file" });
    charFileTrash.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
    const charAllBtn = h("button", { type: "button", class: "ml-char-all", title: "Put every character of this list in the Summary caption (skips anyone already there)" }, ["All cast → main caption"]);
    const charCards = h("div", { class: "ml-char-cards" });
    const charAbbr = h("input", { type: "text", class: "ml-char-abbr", maxlength: "5", placeholder: "LS", "aria-label": "Abbreviation" });
    const charName = h("input", { type: "text", class: "ml-char-name", placeholder: "Full name", "aria-label": "Full name" });
    const charDesc = h("textarea", { class: "ml-char-desc", rows: "2", placeholder: "Description", "aria-label": "Description" });
    const charSaveBtn = h("button", { type: "button", class: "ml-char-save" }, ["Save"]);
    const charCancelBtn = h("button", { type: "button", class: "ml-char-cancel" }, ["Cancel"]);
    const charDeleteBtn = h("button", { type: "button", class: "ml-char-delete" }, ["Delete"]);
    const charNewCharBtn = h("button", { type: "button", class: "ml-char-new-char", title: "Type a new character into this list" }, ["+ New character"]);
    const charMsg = h("div", { class: "ml-char-msg" });
    // Advanced = the character's MOSS tags; a new box gets them too
    const charTags = chipEditor([], () => {});
    const charAdvBtn = h("button", { type: "button", class: "ml-char-adv-btn", "aria-expanded": "false" });
    const charAdvBody = h("div", { class: "ml-char-adv-body" }, [
        h("div", { class: "ml-char-adv-field" }, [h("span", { class: "ml-fld-label" }, ["Tags"]), charTags.el]),
    ]);
    const charAdv = h("div", { class: "ml-char-adv" }, [charAdvBtn, charAdvBody]);
    function setAdvOpen(open) {
        charAdvBody.classList.toggle("ml-hidden", !open);
        charAdvBtn.setAttribute("aria-expanded", String(open));
        charAdvBtn.textContent = `${open ? "▾" : "▸"} Tags`;
        storeSet("ml-char-adv-open", open ? "1" : "0");
    }
    charAdvBtn.addEventListener("click", () => setAdvOpen(charAdvBody.classList.contains("ml-hidden")));
    const charEditTitle = h("div", { class: "ml-char-edit-title" });
    // the editor takes the place of the card being edited (or sits on top for a new character)
    const charEditor = h("div", { class: "ml-char-editor" }, [
        charEditTitle,
        h("div", { class: "ml-row" }, [charAbbr, charName]),
        charDesc,
        charAdv,
        h("div", { class: "ml-row ml-char-actions" }, [charSaveBtn, charCancelBtn, charDeleteBtn]),
    ]);

    const charState = { file: null, example: false, characters: [] };
    let editingAbbr = null; // null: no editor; "": a new character; else the abbreviation being edited

    function storeGet(key) {
        try {
            return localStorage.getItem(key);
        } catch {
            return null;
        }
    }

    function storeSet(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch {
            /* storage unavailable: the choice just isn't remembered */
        }
    }

    function charMessage(text, isError = false) {
        charMsg.textContent = text;
        charMsg.classList.toggle("ml-char-error", isError);
    }

    function promptMessage(text, isError = false) {
        promptMsg.textContent = text;
        promptMsg.classList.toggle("ml-char-error", isError);
    }

    function flash(button) {
        button.classList.add("ml-invalid");
        setTimeout(() => button.classList.remove("ml-invalid"), 1200);
    }

    async function charRequest(path, body) {
        const res = await fetch(`${CHAR_API}${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || `Request failed (${res.status})`);
        return data;
    }

    // the file's own order, which the user sets by dragging cards in the Cast tab
    const sortedCharacters = () => [...charState.characters];
    const CAST_DRAG_TYPE = "application/x-ml-cast";
    let castDragCard = null;

    // the item numbers ("#2") of the boxes whose caption names the character
    function boxesWith(c) {
        const nums = [];
        for (const it of shownItems()) {
            if (mlCaptionHas(it.caption, c.abbr)) nums.push(itemNumber(it));
        }
        return nums;
    }

    function fillEditor(c) {
        charAbbr.value = c ? c.abbr : "";
        charName.value = c ? c.name : "";
        charDesc.value = c ? c.description : "";
        charTags.set(c?.tags || []);
        charEditTitle.textContent = c ? `Editing · ${c.name}` : "New character";
        charDeleteBtn.classList.toggle("ml-hidden", !c);
        requestAnimationFrame(() => autoGrow(charDesc));
    }

    function openEditor(c) {
        editingAbbr = c ? c.abbr : "";
        fillEditor(c);
        renderCastCards();
        (c ? charName : charAbbr).focus();
    }

    function closeEditor() {
        editingAbbr = null;
        renderCastCards();
    }

    function castCard(c) {
        const inBoxes = boxesWith(c);
        const newBox = h("button", { type: "button", class: "ml-cast-newbox", title: `New box with (${c.abbr}) in it` }, ["+ Box"]);
        newBox.addEventListener("click", () => addBox("character", c));
        const into = h("button", { type: "button", class: "ml-cast-into", title: `Put (${c.abbr}) in the box selected on the canvas` }, ["Into box"]);
        into.addEventListener("click", () => putInSelectedBox(c, into));
        const toCaption = h("button", { type: "button", class: "ml-cast-caption", title: "Only add the character's line to the Summary caption" }, ["Caption"]);
        toCaption.addEventListener("click", () => {
            charMessage(addCharacterLine(c) ? `Added (${c.abbr}) to the caption.` : `(${c.abbr}) is already in the caption.`);
            recordHistory();
            if (!mlCaptionHas(sumCaption.value, c.abbr)) flash(toCaption);
        });
        const edit = h("button", { type: "button", class: "ml-cast-edit", title: "Edit this character" }, ["Edit"]);
        edit.addEventListener("click", () => openEditor(c));
        if (charState.example) edit.classList.add("ml-hidden");
        const tags = (c.tags || []).map((t) => h("span", { class: "ml-cast-tag" }, [t]));
        const canDrag = !charState.example && !!charState.file && editingAbbr === null && charState.characters.length > 1;
        const card = h("div", { class: `ml-cast-card${inBoxes.length ? " ml-cast-in" : ""}${canDrag ? " ml-cast-draggable" : ""}` }, [
            canDrag ? h("span", { class: "ml-cast-grip", title: "Drag to reorder", "aria-hidden": "true" }, ["⋮⋮"]) : null,
            h("span", { class: "ml-cast-disc", "aria-hidden": "true" }, [c.abbr]),
            h("div", { class: "ml-cast-body" }, [
                h("div", { class: "ml-cast-top" }, [
                    h("span", { class: "ml-cast-name" }, [c.name]),
                    inBoxes.length ? h("span", { class: "ml-cast-where" }, [`in box ${inBoxes.map((n) => `#${n}`).join(", ")}`]) : null,
                ]),
                c.description ? h("div", { class: "ml-cast-desc" }, [c.description]) : null,
                tags.length ? h("div", { class: "ml-cast-meta" }, tags) : null,
                h("div", { class: "ml-cast-btns" }, [newBox, into, toCaption, edit]),
            ]),
        ]);
        card.dataset.abbr = c.abbr;
        if (canDrag) {
            card.draggable = true;
            card.addEventListener("dragstart", (ev) => {
                castDragCard = card;
                ev.dataTransfer.effectAllowed = "move";
                ev.dataTransfer.setData(CAST_DRAG_TYPE, c.abbr);
                requestAnimationFrame(() => card.classList.add("ml-cast-dragging"));
            });
            card.addEventListener("dragend", () => {
                card.classList.remove("ml-cast-dragging");
                castDragCard = null;
                saveCastOrder();
            });
        }
        return card;
    }

    // a dragged card moves live as it passes over the others; dropping saves the new order
    charCards.addEventListener("dragover", (ev) => {
        if (!castDragCard) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = "move";
        const over = ev.target.closest?.(".ml-cast-card");
        if (!over || over === castDragCard || over.parentNode !== charCards) return;
        const r = over.getBoundingClientRect();
        charCards.insertBefore(castDragCard, ev.clientY < r.top + r.height / 2 ? over : over.nextSibling);
    });
    charCards.addEventListener("drop", (ev) => {
        if (castDragCard) ev.preventDefault();
    });

    async function saveCastOrder() {
        const order = [...charCards.querySelectorAll(":scope > .ml-cast-card")].map((el) => el.dataset.abbr);
        const before = charState.characters.map((c) => c.abbr);
        if (order.length !== before.length || order.every((a, i) => a === before[i])) return;
        const byAbbr = new Map(charState.characters.map((c) => [c.abbr, c]));
        charState.characters = order.map((a) => byAbbr.get(a));
        try {
            applyFile(await charRequest("/reorder", { name: charState.file, order }));
            charMessage("Order saved.");
        } catch (e) {
            await openCharFile(charState.file); // back to the order on disk
            charMessage(e.message, true);
        }
    }

    function renderCastCards() {
        charCards.textContent = "";
        const sorted = sortedCharacters();
        if (editingAbbr === "") charCards.appendChild(charEditor);
        for (const c of sorted) charCards.appendChild(editingAbbr === c.abbr ? charEditor : castCard(c));
        if (!sorted.length && editingAbbr !== "") {
            charCards.appendChild(h("div", { class: "ml-cast-empty" }, [charState.file ? "No characters in this list yet." : "Choose a character list above."]));
        }
        const ro = charState.example || !charState.file;
        charNewCharBtn.disabled = ro;
        charAllBtn.disabled = !sorted.length;
        charSaveBtn.disabled = ro;
        charFileTrash.disabled = ro;
        charFileTrash.title = charState.example ? "Examples can't be deleted" : "Delete this character file";
    }

    function applyFile(data) {
        charState.file = data.name;
        charState.example = data.example;
        charState.characters = data.characters;
        charFileSelect.value = data.name;
        if (editingAbbr && !data.characters.some((c) => c.abbr === editingAbbr)) editingAbbr = null;
        renderCastCards();
        if (charState.example) charMessage("Examples are read-only. Use New file to make your own.");
    }

    async function openCharFile(name) {
        charMessage("");
        editingAbbr = null;
        try {
            applyFile(await charRequest(`/file?name=${encodeURIComponent(name)}`));
        } catch (e) {
            charState.file = name;
            charState.example = false;
            charState.characters = [];
            renderCastCards();
            charFileTrash.disabled = false; // a damaged file can still be deleted
            charNewCharBtn.disabled = true;
            charMessage(e.message, true);
        }
    }

    function closeCharFile() {
        charMessage("");
        editingAbbr = null;
        charState.file = null;
        charState.example = false;
        charState.characters = [];
        charFileSelect.value = "";
        renderCastCards();
    }

    async function loadCharFiles(selectName) {
        try {
            const { files } = await charRequest("/files");
            charFileSelect.textContent = "";
            charFileSelect.appendChild(h("option", { value: "" }, ["Choose character list"]));
            for (const f of files) charFileSelect.appendChild(h("option", { value: f }, [f]));
            if (!files.length) {
                closeCharFile();
                charFileTrash.disabled = true;
                charMessage("No character files. Use New file.", true);
                return;
            }
            // no list is open until one is picked, so no personal names show on a fresh page
            if (selectName && files.includes(selectName)) await openCharFile(selectName); // just made or imported
            else closeCharFile();
        } catch (e) {
            charMessage(e.message, true);
        }
    }

    charFileSelect.addEventListener("change", () => (charFileSelect.value ? openCharFile(charFileSelect.value) : closeCharFile()));
    charNewCharBtn.addEventListener("click", () => {
        openEditor(null);
        charMessage("Type the new character, then Save.");
    });
    charCancelBtn.addEventListener("click", () => {
        charMessage("");
        closeEditor();
    });

    // the character's line joins the Summary caption; true if it was added
    // the caller records the undo step, so a box and its line are one step
    function addCharacterLine(c) {
        const sumNext = mlAppendCharacter(sumCaption.value, c);
        if (!sumNext) return false;
        sumCaption.value = sumNext;
        state.summary.caption = sumNext;
        autoGrow(sumCaption);
        saveLayout();
        return true;
    }

    charAllBtn.addEventListener("click", () => {
        const added = sortedCharacters().filter((c) => addCharacterLine(c));
        recordHistory();
        if (added.length) charMessage(`Added ${added.map((c) => `(${c.abbr})`).join(" ")} to the main caption.`);
        else charMessage("Everyone in this list is already in the main caption.");
    });

    // "(ABBR)" into the selected box, with the character's tags, and its line in the Summary caption
    function putInSelectedBox(c, button) {
        const item = state.items.find((it) => it.id === selectedId);
        if (!item) {
            flash(button);
            charMessage("Click a box on the canvas first, or use + Box.", true);
            return;
        }
        const n = itemNumber(item);
        const boxNext = mlAddAbbr(item.caption, c.abbr);
        const tagsNext = mlMergeList(item.tags, c.tags || [], ML_MAX_TAGS);
        const listsChanged = tagsNext.length !== item.tags.length;
        const labelChanged = item.label !== "character";
        if (boxNext !== null) item.caption = boxNext;
        item.tags = tagsNext;
        item.label = "character";
        const lineAdded = addCharacterLine(c);
        if (boxNext !== null || listsChanged || labelChanged) renderAll(); // one undo step
        else recordHistory();
        if (boxNext === null && !lineAdded && !listsChanged && !labelChanged) charMessage(`(${c.abbr}) is already in box #${n} and the caption.`);
        else charMessage(`Added (${c.abbr}) to box #${n}${lineAdded ? " and its line to the caption" : ""}.`);
    }

    charSaveBtn.addEventListener("click", async () => {
        try {
            const data = await charRequest("/save", { name: charState.file, abbr: charAbbr.value, full_name: charName.value, description: charDesc.value, tags: charTags.get() });
            const abbr = charAbbr.value.trim();
            editingAbbr = null;
            applyFile(data);
            charMessage(`Saved ${abbr} to ${data.name}.`);
        } catch (e) {
            flash(charSaveBtn);
            charMessage(e.message, true);
        }
    });

    charDeleteBtn.addEventListener("click", async () => {
        const abbr = editingAbbr;
        if (!abbr || !window.confirm(`Delete ${abbr} from ${charState.file}?`)) return;
        try {
            editingAbbr = null;
            applyFile(await charRequest("/delete", { name: charState.file, abbr }));
            charMessage(`Deleted ${abbr}.`);
        } catch (e) {
            flash(charDeleteBtn);
            charMessage(e.message, true);
        }
    });

    charFileTrash.addEventListener("click", async () => {
        const name = charState.file;
        if (!name || charState.example) return;
        if (!window.confirm(`Delete ${name}?

It is moved to the characters/deleted folder, so it can be put back by hand.`)) return;
        try {
            await charRequest("/delete_file", { name });
            await loadCharFiles();
            charMessage(`Deleted ${name} (kept in characters/deleted).`);
        } catch (e) {
            flash(charFileTrash);
            charMessage(e.message, true);
        }
    });

    charNewFileBtn.addEventListener("click", async () => {
        const name = window.prompt("Name for the new character file:");
        if (!name || !name.trim()) return;
        try {
            const data = await charRequest("/file", { name });
            await loadCharFiles(data.name);
            charMessage(`Created ${data.name}.`);
        } catch (e) {
            flash(charNewFileBtn);
            charMessage(e.message, true);
        }
    });

    charImportBtn.addEventListener("click", () => charImportInput.click());
    charImportInput.addEventListener("change", async () => {
        const file = charImportInput.files[0];
        charImportInput.value = "";
        if (!file) return;
        try {
            const data = await charRequest("/import", { name: file.name, content: await file.text() });
            await loadCharFiles(data.name);
            charMessage(`Imported ${data.name}.`);
        } catch (e) {
            flash(charImportBtn);
            charMessage(e.message, true);
        }
    });

    // ----- + Character: pick who goes in the new box -----

    function closeCharPick() {
        charPickMenu.classList.add("ml-hidden");
        addCharBtn.setAttribute("aria-expanded", "false");
    }

    function openCharPick() {
        charPickMenu.textContent = "";
        const sorted = sortedCharacters();
        charPickMenu.appendChild(h("div", { class: "ml-char-pick-title" }, [charState.file ? "Who goes in the new box?" : "No character list open"]));
        for (const c of sorted) {
            const where = boxesWith(c);
            charPickMenu.appendChild(
                h("button", { type: "button", class: "ml-char-pick-item", role: "menuitem", onclick: () => (closeCharPick(), addBox("character", c)) }, [
                    h("span", { class: "ml-cast-disc ml-cast-disc-sm", "aria-hidden": "true" }, [c.abbr]),
                    h("span", { class: "ml-char-pick-name" }, [c.name]),
                    where.length ? h("span", { class: "ml-char-pick-where" }, [`in #${where.join(", #")}`]) : null,
                ]),
            );
        }
        if (!charState.file) {
            charPickMenu.appendChild(h("button", { type: "button", class: "ml-char-pick-item", role: "menuitem", onclick: () => (closeCharPick(), showTab("cast")) }, ["Open a list in the Cast tab"]));
        }
        charPickMenu.appendChild(h("div", { class: "ml-char-pick-sep" }));
        charPickMenu.appendChild(h("button", { type: "button", class: "ml-char-pick-item ml-char-pick-empty", role: "menuitem", onclick: () => (closeCharPick(), addBox("character")) }, ["Empty character box"]));
        charPickMenu.classList.remove("ml-hidden");
        addCharBtn.setAttribute("aria-expanded", "true");
        charPickMenu.querySelector("button")?.focus();
    }

    addCharBtn.addEventListener("click", () => (charPickMenu.classList.contains("ml-hidden") ? openCharPick() : closeCharPick()));
    document.addEventListener("pointerdown", (ev) => {
        if (!charPickMenu.classList.contains("ml-hidden") && !addBar.contains(ev.target)) closeCharPick();
    });
    addObjBtn.addEventListener("click", () => addBox("object"));
    addTextBtn.addEventListener("click", () => addBox("text"));

    // ----- tabs under the Summary -----

    const TABS = [
        ["boxes", "Boxes"],
        ["cast", "Cast"],
    ];
    const boxesCount = h("span", { class: "ml-tab-count" });
    const tabButtons = new Map();
    const tabPanels = new Map();
    const tabBar = h("div", { class: "ml-tabs", role: "tablist" });
    for (const [key, label] of TABS) {
        const btn = h("button", { type: "button", class: "ml-tab", role: "tab", id: `ml-tab-${key}`, "aria-controls": `ml-panel-${key}`, "aria-selected": "false" }, [label, key === "boxes" ? boxesCount : null]);
        btn.addEventListener("click", () => showTab(key));
        tabButtons.set(key, btn);
        tabBar.appendChild(btn);
    }

    function showTab(key) {
        if (!tabPanels.has(key)) key = "boxes";
        for (const [k, btn] of tabButtons) {
            btn.setAttribute("aria-selected", String(k === key));
            btn.classList.toggle("ml-tab-on", k === key);
            tabPanels.get(k).classList.toggle("ml-hidden", k !== key);
        }
        storeSet("ml-side-tab", key);
    }

    const panel = (key, children) => {
        const el = h("div", { class: `ml-tabpanel ml-tabpanel-${key}`, role: "tabpanel", id: `ml-panel-${key}`, "aria-labelledby": `ml-tab-${key}` }, children);
        tabPanels.set(key, el);
        return el;
    };

    const boxesPanel = panel("boxes", [h("div", { class: "ml-row ml-boxes-head" }, [h("span", { class: "ml-hint" }, ["Edit a box here or on the canvas."]), clearBtn]), listEl]);
    const castPanel = panel("cast", [
        h("div", { class: "ml-cast-pick" }, [h("label", { class: "ml-fld-label ml-cast-pick-label" }, ["Character list"]), charFileSelect]),
        h("div", { class: "ml-row ml-cast-files" }, [charNewFileBtn, charImportBtn, charFileTrash]),
        charAllBtn,
        charMsg,
        charCards,
        charNewCharBtn,
    ]);
    // image, files and size: one box in the left column (built further down)
    const drawerPart = h("div", { class: "ml-section ml-drawer-part" }, [
        h("div", { class: "ml-subhead" }, ["Reference image"]),
        h("div", { class: "ml-row" }, [loadImageBtn, clearImageBtn, fromT2IBtn, fromI2IBtn]),
        h("div", { class: "ml-row" }, [h("label", {}, ["Opacity"]), imageOpacity]),
        h("div", { class: "ml-hint" }, ["Or drop / paste (Ctrl+V) an image onto the canvas. A new image clears the old boxes and captions."]),
        keepRow,
        h("div", { class: "ml-subhead" }, ["Boxes from the picture"]),
        h("div", { class: "ml-row" }, [boxesBtn, recheckBtn, boxesStop]),
        boxesMsg,
        h("div", { class: "ml-row ml-boxes-opts" }, [h("span", { class: "ml-fld-label" }, ["Leave out"]), ...omitInputs.map((o) => o.el)]),
        h("div", { class: "ml-row ml-boxes-opts" }, [h("label", {}, ["Picture is", boxesCanvas]), h("label", { title: "It first notes every character and piece of text, then places the boxes from its notes. Slower" }, [boxesThink, "Think first"])]),
        h("div", { class: "ml-row ml-boxes-opts" }, [h("label", { title: "When it has found the people, it stops and shows them numbered on the picture, so you can say who each one is from a character list. Off: everyone is described from the picture" }, [boxesWho, "Ask who the people are"])]),
        h("div", { class: "ml-subhead" }, ["Scenes"]),
        h("div", { class: "ml-row ml-prompt-btns" }, [saveJsonBtn, loadJsonBtn]),
        h("div", { class: "ml-subhead" }, ["Prompts"]),
        h("div", { class: "ml-row ml-prompt-btns" }, [loadPromptBtn, fromT2IPromptBtn, fromPictureBtn]),
        h("div", { class: "ml-subhead" }, ["Session"]),
        h("div", { class: "ml-row" }, [restoreBtn]),
        promptMsg,
        h("div", { class: "ml-subhead" }, ["Size"]),
        ...resolutionRows,
    ]);
    const tabsSection = h("div", { class: "ml-section ml-tabs-section" }, [tabBar, boxesPanel, castPanel]);

    // workflow order: go buttons, add a box, Summary (used on every image), then the tabs
    const side = h("div", { class: "ml-side" }, [submitSection, sendMsg, addBar, summarySection, tabsSection]);

    // the stage sits in a frame; zooming and panning stay inside it
    const frame = h("div", { class: "ml-frame" }, [stage]);

    // ----- Image & Files: a column on the left, there only while it is open; its button is under the canvas -----

    const drawerBtn = h("button", { type: "button", class: "ml-drawer-btn", "aria-controls": "ml-drawer", title: "Reference image, boxes from a picture, scenes, prompts and size" }, ["Image & Files"]);
    const drawerClose = h("button", { type: "button", class: "ml-drawer-close", title: "Close", "aria-label": "Close Image & Files" }, ["\u00D7"]);
    const drawerHead = h("div", { class: "ml-drawer-head" }, [h("h2", { class: "ml-drawer-title" }, ["Image & Files"]), drawerClose]);
    const drawerBody = h("div", { class: "ml-side ml-drawer-body" }, [drawerPart]);
    const drawer = h("section", { id: "ml-drawer", class: "ml-drawer ml-drawer-closed" }, [drawerHead, drawerBody]);
    let drawerOpen = storeGet("ml-drawer-open") === "1";

    function setDrawerOpen(open) {
        drawerOpen = open;
        drawer.classList.toggle("ml-drawer-closed", !open);
        drawerBtn.classList.toggle("ml-drawer-btn-on", open);
        drawerBtn.setAttribute("aria-expanded", String(open));
        storeSet("ml-drawer-open", open ? "1" : "0");
        fitStage();
    }
    drawerBtn.addEventListener("click", () => setDrawerOpen(!drawerOpen));
    drawerClose.addEventListener("click", () => {
        setDrawerOpen(false);
        drawerBtn.focus();
    });

    // shown over the canvas when a reference image turns out to hold another layout
    const offerBtn = h("button", { type: "button", class: "ml-offer-open" }, ["Open its layout"]);
    const offerClose = h("button", { type: "button", class: "ml-offer-close", title: "Dismiss", "aria-label": "Dismiss" }, ["\u00D7"]);
    const offerBar = h("div", { class: "ml-offer ml-hidden", role: "status" }, [h("span", {}, ["This picture holds a layout."]), offerBtn, offerClose]);
    canvasSection.append(frame, drawerBtn, offerBar);

    // LoRA picker, mirroring the txt2img LoRA tab's cards
    const loraSearch = h("input", { type: "text", class: "ml-lora-search", placeholder: "Search..." });
    const loraFolder = h("select", { class: "ml-lora-folder", title: "Active Lora folder" });
    const loraClose = h("button", { type: "button", class: "ml-dialog-close", title: "Close" }, ["×"]);
    const loraGrid = h("div", { class: "extra-network-cards ml-lora-grid" });
    const loraDirs = h("div", { class: "ml-lora-dirs" }); // the LoRA tab's subfolder buttons
    let loraSub = ""; // chosen subfolder, as the LoRA tab writes it (`Body\`); "" = all
    const loraModal = h("div", { class: "ml-modal ml-hidden" }, [
        h("div", { class: "ml-dialog ml-lora-dialog" }, [
            loraClose,
            h("div", { class: "ml-row ml-lora-controls" }, [loraSearch, loraFolder]),
            loraDirs,
            h("div", { class: "extra-network-pane ml-lora-pane" }, [loraGrid]), // borrows the LoRA tab's card styling
        ]),
    ]);

    // saved layouts in the extension's JSONscenes/ folder (scripts/moss_layout.py)
    const SCENE_API = "/moss_layout/scenes";
    let currentScene = ""; // path of the last scene loaded or saved, offered as the Save name

    // who's who: the people LoRA Forge found, named from a character list while it waits
    const whoPicture = h("div", { class: "ml-who-picture" });
    const whoFile = h("select", { class: "ml-who-file" });
    const whoRows = h("div", { class: "ml-who-rows" });
    const whoMsg = h("div", { class: "ml-char-msg", role: "status" });
    const whoGo = h("button", { type: "button", class: "ml-who-go" }, ["Continue"]);
    const whoStop = h("button", { type: "button", class: "ml-who-stop", title: "Stop making boxes. Nothing is changed" }, ["Stop"]);
    const whoModal = h("div", { class: "ml-modal ml-hidden" }, [
        h("div", { class: "ml-dialog ml-who-dialog", role: "dialog", "aria-label": "Who's who" }, [
            whoPicture,
            h("div", { class: "ml-who-side" }, [
                h("div", { class: "ml-subhead" }, ["Who's who"]),
                h("div", { class: "ml-hint" }, ["Say who each numbered person is, or leave them Unknown to have them described from the picture."]),
                h("label", { class: "ml-who-row" }, [h("span", {}, ["Character list"]), whoFile]),
                whoRows,
                whoMsg,
                h("div", { class: "ml-row" }, [whoGo, whoStop]),
            ]),
        ]),
    ]);

    const root = h("div", { class: "ml-root" }, [drawer, canvasSection, side, modal, loraModal, whoModal, imageInput, pictureInput, charImportInput]);

    tab.textContent = "";
    tab.appendChild(root);
    addGrowable(sumCaption);
    addGrowable(sumExtra);

    function loadDraft(draft) {
        setPinned(true);
        state.width = draft.width;
        state.height = draft.height;
        state.summary.caption = draft.summary.caption;
        state.summary.meta = draft.summary.meta.join(", ");
        state.summary.canvas = draft.summary.canvas;
        state.summary.extra = draft.extra || ""; // was always ""
        state.items = draft.items.map((item) => ({
            id: ++idCounter,
            label: item.label,
            caption: item.caption,
            text: item.text || "",
            tags: mlCleanTags(item.tags),
            bbox: item.bbox.slice(),
            ...(item.hidden ? { hidden: true } : {}),
            ...(item.sent ? { sent: true } : {}), // came from LoRA Forge: the next send replaces it
        }));

        widthInput.value = state.width;
        heightInput.value = state.height;
        showSummary();

        fitStage();
        renderAll();
    }

    function showSummary() {
        sumCaption.value = state.summary.caption;
        sumMeta.value = state.summary.meta;
        sumExtra.value = state.summary.extra;
        autoGrow(sumCaption);
        autoGrow(sumExtra);
        canvasRadioInputs.forEach((radio) => {
            radio.checked = radio.value === state.summary.canvas;
        });
    }

    function openDialog() {
        loadPromptBtn.classList.remove("ml-invalid");
        dialogInput.value = "";
        dialogWidth.value = state.width;
        dialogHeight.value = state.height;
        modal.classList.remove("ml-hidden");
        dialogInput.focus();
    }

    function closeDialog() {
        modal.classList.add("ml-hidden");
    }

    function handleDialogLoad() {
        const text = dialogInput.value.trim();
        if (text === "") {
            closeDialog();
            return;
        }
        try {
            const draft = mlDecompilePrompt(text, parseFloat(dialogWidth.value), parseFloat(dialogHeight.value));
            loadDraft(draft);
            promptMessage("");
        } catch (e) {
            loadPromptBtn.classList.add("ml-invalid");
            promptMessage(`Couldn't load that prompt: ${e.message}`, true);
        }
        closeDialog();
    }

    // ----- LoRA picker -----

    const loraCardsHtml = () => document.getElementById("txt2img_lora_cards_html");
    const loraFolderSource = () => document.querySelector("#txt2img_lora_folder_select");

    // the same subfolder buttons the LoRA tab shows above its cards ("all", "Body\\", ...)
    function renderLoraDirs() {
        loraDirs.textContent = "";
        const subs = [...(document.getElementById("txt2img_lora_dirs")?.querySelectorAll("button") ?? [])]
            .map((b) => (b.classList.contains("search-all") ? "" : b.textContent.trim()));
        if (!subs.includes(loraSub)) loraSub = "";
        loraDirs.classList.toggle("ml-hidden", subs.length === 0);
        for (const sub of subs) {
            loraDirs.appendChild(h("button", {
                type: "button",
                class: `ml-lora-dir${sub === loraSub ? " ml-lora-dir-on" : ""}`,
                onclick: () => {
                    loraSub = sub;
                    renderLoraDirs();
                    renderLoraCards();
                },
            }, [sub || "all"]));
        }
    }

    // the card's path below the LoRA root ("LORAS\Moss\Body\name.safetensors"), as the tab's search uses it
    const loraCardPath = (card) => (card.querySelector(".search_terms")?.textContent ?? "").toLowerCase().replace(/\//g, "\\");

    function renderLoraCards() {
        loraGrid.textContent = "";
        const query = loraSearch.value.trim().toLowerCase();
        const sub = loraSub && "\\" + loraSub.toLowerCase().replace(/\//g, "\\").replace(/^\\+/, "");
        const cards = loraCardsHtml()?.querySelectorAll(".card") ?? [];
        for (const card of cards) {
            if (query && !card.textContent.toLowerCase().includes(query)) continue;
            if (sub && !loraCardPath(card).includes(sub)) continue;
            const clone = card.cloneNode(true);
            clone.removeAttribute("onclick");
            clone.removeAttribute("style");
            clone.classList.remove("hidden"); // the whole active folder, whatever subfolder or search txt2img's tab is left on
            clone.querySelector(".button-row")?.remove();
            clone.addEventListener("click", () => pickLora(card));
            loraGrid.appendChild(clone);
        }
        if (!loraGrid.childElementCount) loraGrid.appendChild(h("div", { class: "ml-lora-empty" }, ["No LoRA found"]));
    }

    function syncLoraFolders() {
        const source = loraFolderSource();
        loraFolder.textContent = "";
        loraFolder.classList.toggle("ml-hidden", !source);
        if (!source) return;
        for (const opt of source.options) loraFolder.appendChild(h("option", { value: opt.value }, [opt.textContent]));
        loraFolder.value = source.value;
    }

    // the LoRA tab's own click handler builds the tag (weight, trigger words, ...); capture it instead of inserting into txt2img
    function pickLora(card) {
        const original = window.cardClicked;
        let tag = null;
        window.cardClicked = (_tabname, textToAdd) => {
            tag = textToAdd;
        };
        try {
            card.click();
        } finally {
            window.cardClicked = original;
        }
        if (!tag) return;
        const onPick = loraTarget;
        closeLoraPicker();
        onPick?.(tag);
    }

    function appendTag(field, tag) {
        const current = field.value.trim();
        if (current.includes(tag)) return; // picked again: already there
        field.value = current ? `${current} ${tag}` : tag;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        autoGrow(field);
    }

    const loraObserver = new MutationObserver(() => {
        if (loraModal.classList.contains("ml-hidden")) return;
        renderLoraDirs();
        renderLoraCards();
    });

    let loraTarget = null; // where the picked tag goes: the summary's Extra

    function openLoraPicker(onPick) {
        loraTarget = onPick;
        syncLoraFolders();
        renderLoraDirs();
        renderLoraCards();
        const cardsHtml = loraCardsHtml();
        if (cardsHtml) loraObserver.observe(cardsHtml, { childList: true, subtree: true });
        loraModal.classList.remove("ml-hidden");
        loraSearch.focus();
    }

    function closeLoraPicker() {
        loraObserver.disconnect();
        loraTarget = null;
        loraModal.classList.add("ml-hidden");
    }

    // an Extra LoRA's trigger words open the main caption on a line of their own, so they are easy to see and edit
    function addTriggerWords(trigger) {
        if (!trigger) return;
        const next = mlPrependTriggerLine(sumCaption.value, trigger);
        if (next === sumCaption.value.trim()) return;
        sumCaption.value = next;
        sumCaption.dispatchEvent(new Event("input", { bubbles: true }));
        autoGrow(sumCaption);
    }

    // trigger words by LoRA name, so a send that keeps the LoRA can keep its words in the caption too
    function knownTriggers() {
        try {
            const v = JSON.parse(storeGet("ml-lora-triggers"));
            return v && typeof v === "object" ? v : {};
        } catch {
            return {};
        }
    }

    function rememberTriggers(tag, trigger) {
        const [name] = mlLoraNames(tag); // fields.js
        if (name) storeSet("ml-lora-triggers", JSON.stringify({ ...knownTriggers(), [name]: trigger }));
    }

    // summary pick: tag in Extra, trigger words on the main caption's first line
    loraBtn.addEventListener("click", () =>
        openLoraPicker((pick) => {
            const { tag, trigger } = mlSplitLoraPick(pick);
            appendTag(sumExtra, tag);
            addTriggerWords(trigger);
            rememberTriggers(tag, trigger);
        }),
    );
    loraClose.addEventListener("click", closeLoraPicker);
    // no close on a click beside the window: it is full screen, and a stray click lost the pick (× or Esc closes)
    loraSearch.addEventListener("input", renderLoraCards);
    loraFolder.addEventListener("change", () => {
        const source = loraFolderSource();
        if (!source) return;
        source.value = loraFolder.value;
        source.dispatchEvent(new Event("change", { bubbles: true }));
    });

    loadPromptBtn.addEventListener("click", openDialog);

    fromT2IPromptBtn.addEventListener("click", () => {
        const text = t2i_prompt.value.trim();
        try {
            if (!text.includes("{")) throw new Error(text ? "it isn't a layout prompt" : "it is empty");
            loadDraft(mlDecompilePrompt(text, mlSnap16(parseInt(t2i_width.value, 10)), mlSnap16(parseInt(t2i_height.value, 10))));
            promptMessage("Loaded txt2img's prompt.");
        } catch (e) {
            flash(fromT2IPromptBtn);
            promptMessage(`Couldn't load txt2img's prompt: ${e.message}`, true);
        }
    });

    // the layout saved in a picture file, or null when it has none
    async function pictureLayout(file) {
        const res = await fetch("/moss_layout/picture", { method: "POST", body: file });
        if (res.status === 404) throw new Error("restart Forge to finish installing this button");
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `HTTP ${res.status}`);
        const found = data.layout;
        return found && mlDecompilePrompt(found.prompt, mlSnap16(found.width), mlSnap16(found.height));
    }

    fromPictureBtn.addEventListener("click", () => {
        pictureInput.value = "";
        pictureInput.click();
    });
    pictureInput.addEventListener("change", async () => {
        const file = pictureInput.files?.[0];
        if (!file) return;
        try {
            const draft = await pictureLayout(file);
            if (!draft) throw new Error("it has no layout saved in it");
            loadDraft(draft);
            promptMessage(`Loaded the layout from ${file.name}.`);
        } catch (e) {
            flash(fromPictureBtn);
            promptMessage(`Couldn't load ${file.name}: ${e.message}`, true);
        }
    });

    let offered = null;
    function showOffer(draft) {
        offered = draft;
        offerBar.classList.toggle("ml-hidden", !draft);
    }
    offerBtn.addEventListener("click", () => {
        loadDraft(offered);
        showOffer(null);
    });
    offerClose.addEventListener("click", () => showOffer(null));

    // a reference image only goes under the boxes; if it holds a layout other than this one, offer it
    async function offerLayout(file) {
        let draft;
        try {
            draft = await pictureLayout(file);
        } catch (e) {
            console.warn("[MOSS Layout] no layout read from the reference image:", e.message);
            return;
        }
        const words = (summary, items) => JSON.stringify([summary, items.map((it) => [it.label, it.caption, it.text || ""])]);
        if (!draft || bgFile !== file || words(draft.summary.caption, draft.items) === words(state.summary.caption, shownItems())) return;
        showOffer(draft);
    }

    dialogClose.addEventListener("click", closeDialog);
    dialogLoad.addEventListener("click", handleDialogLoad);

    async function sceneRequest(path, body) {
        const res = await fetch(`${SCENE_API}${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(data.detail || `Request failed (${res.status})`);
            err.status = res.status;
            throw err;
        }
        return data;
    }

    saveJsonBtn.addEventListener("click", async () => {
        const name = prompt("Save to JSONscenes as (use / for a folder, e.g. My story/01 Opening)", currentScene.replace(/\.json$/i, "") || "layout");
        if (name === null || name.trim() === "") return;
        const content = JSON.stringify(buildJson(), null, 2);
        try {
            let data;
            try {
                data = await sceneRequest("/save", { path: name, content });
            } catch (e) {
                if (e.status !== 409 || !confirm(`${e.message} Replace it?`)) throw e;
                data = await sceneRequest("/save", { path: name, content, overwrite: true });
            }
            currentScene = data.path;
            promptMessage(`Saved ${data.path}`);
        } catch (e) {
            flash(saveJsonBtn);
            promptMessage(`Couldn't save: ${e.message}`, true);
        }
    });

    // Load JSON: the Windows Open dialog, starting in JSONscenes (or the last scene's subfolder)
    let picking = false;
    loadJsonBtn.addEventListener("click", async () => {
        if (picking) return; // the dialog is already open, perhaps behind the browser
        picking = true;
        loadJsonBtn.classList.remove("ml-invalid");
        loadJsonBtn.disabled = true;
        try {
            const data = await sceneRequest(`/pick?start=${encodeURIComponent(currentScene)}`);
            if (data.cancelled) return;
            try {
                loadDraft(mlDecompilePrompt(data.content, NaN, NaN));
            } catch (e) {
                loadJsonBtn.classList.add("ml-invalid");
                promptMessage(`Couldn't load ${data.name}: ${e.message}`, true);
                return;
            }
            currentScene = data.path; // "" for a file outside JSONscenes
            promptMessage(`Loaded ${data.path || data.name}`);
        } catch (e) {
            flash(loadJsonBtn);
            promptMessage(`Couldn't open the file dialog: ${e.message}`, true);
        } finally {
            picking = false;
            loadJsonBtn.disabled = false;
        }
    });

    // ----- background image -----

    // an <img> with a blob: URL, not a CSS data: URL, which Chrome silently drops past ~2 MB
    const bgEl = h("img", { class: "ml-bg", alt: "", draggable: "false" });
    let bgFile = null; // the loaded reference image, sent to img2img
    let depthBusy = false; // a depth map is being made
    let boxesBusy = false; // LoRA Forge is looking at a picture

    function setBackground(file, url) {
        if (bgEl.src.startsWith("blob:")) URL.revokeObjectURL(bgEl.src);
        bgFile = file;
        showOffer(null); // it was about the picture before
        if (url) bgEl.src = url;
        else bgEl.removeAttribute("src");
        stage.classList.toggle("ml-has-image", !!file);
        clearImageBtn.disabled = !file;
        imageOpacity.disabled = !file;
        sendDepth.disabled = !file || depthBusy;
        boxesBtn.disabled = recheckBtn.disabled = !file || boxesBusy;
    }

    // preview only; the image sent to img2img stays untouched
    imageOpacity.addEventListener("input", () => {
        bgEl.style.opacity = String(imageOpacity.value / 100);
    });

    loadImageBtn.addEventListener("click", () => {
        loadImageBtn.classList.remove("ml-invalid");
        imageInput.value = "";
        imageInput.click();
    });

    // a new picture starts a new layout at its own size, keeping only what is ticked under Keep. One undo step
    function startOver(width, height) {
        const had = !mlBlankLayout(state);
        const keep = { lora: keepLoraInput.checked, characters: keepCharsInput.checked, mine: keepMineInput.checked };
        const { caption, extra, items } = mlKeepForNewPicture(state, keep, charState.characters, knownTriggers()); // characters.js
        const kept = items.map((it) => ({ ...it, bbox: mlScaleBox(it.bbox, state.width, state.height, width, height) }));
        selectedId = null;
        currentScene = ""; // Save JSON must not offer the old picture's file
        loadDraft({ width, height, summary: { caption, meta: [], canvas: "single" }, extra, items: kept.length ? kept : [newItem()] });
        if (!boxesBusy) boxesMessage(had ? "New picture: the old boxes and captions are cleared. Undo brings them back." : "");
    }

    // takes the image's resolution and clears the old picture's layout; `button` turns red if it cannot be read
    function loadBackground(file, button) {
        [loadImageBtn, fromT2IBtn, fromI2IBtn].forEach((b) => b.classList.remove("ml-invalid"));
        setBackground(null); // a new pick always replaces the last one, even if it fails to load
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            // the prompt format needs multiples of 16; the image stretches by at most 8 px a side
            setBackground(file, url);
            startOver(round16(img.naturalWidth), round16(img.naturalHeight));
            offerLayout(file);
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            button.classList.add("ml-invalid");
        };
        img.src = url;
    }

    imageInput.addEventListener("change", () => {
        const file = imageInput.files?.[0];
        if (file) loadBackground(file, loadImageBtn);
    });

    async function loadBackgroundFromUrl(src, button) {
        button.classList.remove("ml-invalid");
        if (!src) {
            button.classList.add("ml-invalid");
            return;
        }
        try {
            const res = await fetch(src);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            loadBackground(await res.blob(), button);
        } catch (e) {
            console.error("[MOSS Layout] could not grab the image:", e);
            button.classList.add("ml-invalid");
        }
    }

    // img2img's input canvases, one per sub-tab (img2img, Sketch, Inpaint, Inpaint sketch)
    const I2I_INPUT_IDS = ["img2img_image", "img2img_sketch", "img2maskimg", "inpaint_sketch"];

    function canvasIn(elemId) {
        const target = document.getElementById(elemId);
        if (!target) return null;
        return Object.values(window.forgeCanvasInstances ?? {}).find((c) => target.contains(document.getElementById(`drawingCanvas_${c.uuid}`))) ?? null;
    }

    function img2imgCanvas() {
        return canvasIn("img2img_image");
    }

    // the sub-tab img2img is left on; hidden Gradio tabs carry display:none themselves, even while img2img is hidden
    function activeI2IInputId() {
        return I2I_INPUT_IDS.find((id) => {
            const tabItem = document.getElementById(id)?.closest(".tabitem");
            return tabItem && tabItem.style.display !== "none";
        });
    }

    // the image on img2img's left: the open sub-tab's input, else any input that has one
    function img2imgInputSrc() {
        const active = activeI2IInputId();
        const order = active ? [active, ...I2I_INPUT_IDS.filter((id) => id !== active)] : I2I_INPUT_IDS;
        for (const id of order) {
            const img = canvasIn(id)?.img;
            if (img) return img;
        }
        return null;
    }

    // a tab's finished image (the gallery on the right): the selected thumbnail, else the open preview, else the first result
    function gallerySrc(tabname) {
        const gallery = document.getElementById(`${tabname}_gallery`);
        if (!gallery) return null;
        const img =
            gallery.querySelector(".thumbnail-item.selected img") ??
            gallery.querySelector(".preview img:not(.thumbnail-item img)") ??
            gallery.querySelector(".thumbnail-item img, .grid-wrap img");
        return img?.src || null;
    }

    // stock Forge Neo keeps no list of its canvases, so there only the result can be read
    fromI2IBtn.addEventListener("click", () => loadBackgroundFromUrl(img2imgInputSrc() || gallerySrc("img2img"), fromI2IBtn));
    fromT2IBtn.addEventListener("click", () => loadBackgroundFromUrl(gallerySrc("txt2img"), fromT2IBtn));

    function openThisTab() {
        const tabButton = Array.from(gradioApp().querySelectorAll("#tabs button")).find((b) => b.textContent.trim() === "MOSS Layout");
        if (tabButton) tabButton.click();
    }

    // beside the other send buttons under a finished picture
    for (const name of ["txt2img", "img2img"]) {
        const next = document.getElementById(`${name}_send_to_extras`);
        if (!next) continue;
        const btn = h("button", { type: "button", id: `${name}_send_to_moss_layout`, class: `${next.className} ml-send-here`, title: "Send image to the MOSS Layout tab as its reference image.", "aria-label": "Send image to MOSS Layout" });
        btn.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><rect x="6.5" y="7" width="5" height="10"/><rect x="14" y="7" width="3.5" height="5"/></svg>';
        btn.addEventListener("click", () => {
            const src = gallerySrc(name);
            if (!src) return; // no picture yet, as with the other send buttons
            loadBackgroundFromUrl(src, name === "txt2img" ? fromT2IBtn : fromI2IBtn);
            openThisTab();
        });
        next.after(btn);
    }

    // ----- drop / paste an image onto the canvas -----

    const isImageFile = (f) => f && f.type.startsWith("image/");

    // an image dragged from another page or a Forge gallery comes as a link, not a file
    function droppedImageUrl(dt) {
        const uri = (dt.getData("text/uri-list") || "").split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("#"));
        if (uri) return uri;
        const html = dt.getData("text/html");
        const m = html && html.match(/<img[^>]+src="([^"]+)"/i);
        return m ? m[1].replace(/&amp;/g, "&") : null;
    }

    let dragDepth = 0;
    canvasSection.addEventListener("dragenter", (ev) => {
        if (castDragCard) return; // a Cast card being reordered, not an image
        ev.preventDefault();
        dragDepth++;
        canvasSection.classList.add("ml-drop-target");
    });
    canvasSection.addEventListener("dragover", (ev) => {
        if (castDragCard) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = "copy";
    });
    canvasSection.addEventListener("dragleave", () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth) canvasSection.classList.remove("ml-drop-target");
    });
    canvasSection.addEventListener("drop", (ev) => {
        ev.preventDefault();
        dragDepth = 0;
        canvasSection.classList.remove("ml-drop-target");
        const file = [...(ev.dataTransfer.files ?? [])].find(isImageFile);
        if (file) return loadBackground(file, loadImageBtn);
        const url = droppedImageUrl(ev.dataTransfer);
        if (url) loadBackgroundFromUrl(url, loadImageBtn);
        else loadImageBtn.classList.add("ml-invalid");
    });

    clearImageBtn.addEventListener("click", () => setBackground(null));

    // puts the reference image into img2img's input canvas
    function sendImageToImg2img() {
        if (!bgFile) return;
        const canvas = img2imgCanvas();
        if (!canvas) return;
        const reader = new FileReader();
        reader.addEventListener("load", () => canvas.loadImage(reader.result));
        reader.readAsDataURL(bgFile);
    }

    // ----- depth: the reference image as a depth map in txt2img's ImageStitch -----

    function sendMessage(text, isError = false) {
        sendMsg.textContent = text;
        sendMsg.classList.toggle("ml-char-error", isError);
    }

    const stitchGallery = () => document.getElementById("script_txt2img_imagestitch_integrated_ref_latent");
    const stitchCount = () => stitchGallery()?.querySelectorAll(".thumbnail-item").length ?? 0;
    const stitchSrc = () => stitchGallery()?.querySelector(".thumbnail-item img")?.src ?? "";
    let depthSrc = ""; // the depth map this tab put in ImageStitch

    async function waitUntil(test, ms) {
        const end = Date.now() + ms;
        while (!test()) {
            if (Date.now() > end) return false;
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return true;
    }

    const SLOW_FORGE_MS = 60000; // Forge can take this long to answer while it loads a model
    const referenceMethod = () => document.querySelector("#setting_moss_do_reference input")?.value ?? "";
    const stitchBox = () => document.querySelector(`#${stitchGallery().closest(".input-accordion").id}-visible-checkbox`);

    // the gallery's own Clear empties it in the browser; Clear All References waits for Forge to answer
    async function clearStitch() {
        depthSrc = "";
        if (stitchCount() === 0) return;
        stitchGallery().querySelector('button[aria-label="Clear"]')?.click();
        if (!(await waitUntil(() => stitchCount() === 0 && stitchGallery().querySelector("input[type=file]"), 10000))) {
            throw new Error("the old reference pictures could not be cleared");
        }
    }

    async function putInStitch(file) {
        if (!stitchGallery()) throw new Error("txt2img has no ImageStitch section");
        const switchesItself = stitchCount() > 0 && stitchBox()?.checked;
        await clearStitch();
        // a build that switches references off for an empty gallery must finish that first, or a late
        // "off" could land after the new picture's "on"
        if (switchesItself) await waitUntil(() => !stitchBox()?.checked, 5000);
        const input = stitchGallery().querySelector("input[type=file]");
        if (!input) throw new Error("ImageStitch did not take the depth map");
        const files = new DataTransfer();
        files.items.add(file);
        input.files = files.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        if (!(await waitUntil(() => stitchSrc(), SLOW_FORGE_MS))) throw new Error("ImageStitch did not take the depth map");
        depthSrc = stitchSrc();
    }

    // some Forge builds switch references on by themselves when a picture arrives; elsewhere tick the
    // section here, and say so when the reference method still has to be picked by hand
    async function referencesOn() {
        const on = await waitUntil(() => stitchBox()?.checked && referenceMethod() === "ai-toolkit", 15000);
        if (stitchBox() && !stitchBox().checked) stitchBox().click();
        return on;
    }

    const readDataUrl = (file) =>
        new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error("the reference image could not be read"));
            reader.readAsDataURL(file);
        });

    async function submitDepth() {
        if (!bgFile || depthBusy || !validate()) return;
        depthBusy = true;
        sendDepth.disabled = true;
        sendMessage("Making the depth map…");
        try {
            const res = await fetch("/moss_layout/depth", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ image: await readDataUrl(bgFile) }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.status === 404) throw new Error("restart Forge to finish installing this button");
            if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `HTTP ${res.status}`);
            const map = await (await fetch(data.image)).blob();
            await putInStitch(new File([map], "depth.png", { type: "image/png" }));
            if (!submit("t2i", `<lora:${data.lora}:1>`)) throw new Error("the layout could not be sent");
            sendMessage("Sent. Waiting for Forge to switch references on…");
            const on = await referencesOn();
            sendMessage(on ? "Sent with its depth map." : "Sent with its depth map. Set [Moss-Image] Reference Method to ai-toolkit before you generate.", !on);
        } catch (e) {
            sendMessage(`Couldn't send with depth: ${e.message}`, true);
        } finally {
            depthBusy = false;
            sendDepth.disabled = !bgFile;
        }
    }

    // a plain send must not keep using the last depth map; pictures added by hand stay
    async function submitPlain() {
        if (!submit("t2i")) return;
        sendMessage("");
        if (!depthSrc || stitchCount() !== 1 || stitchSrc() !== depthSrc) return;
        try {
            await clearStitch();
        } catch (e) {
            sendMessage(`The last depth map is still in ImageStitch: ${e.message}`, true);
        }
    }

    // ----- canvas sizing -----

    // the stage fills the space above the Image & Files button
    const FRAME_GAP = 12; // .ml-frame's bottom margin
    function fitStage() {
        const cs = getComputedStyle(canvasSection);
        const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
        const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
        const reserve = drawerBtn.offsetHeight || 34;
        const cw = Math.max(1, canvasSection.clientWidth - padX);
        const ch = Math.max(1, canvasSection.clientHeight - padY - FRAME_GAP - reserve);
        const ratio = state.width / state.height;
        let w = cw;
        let hgt = cw / ratio;
        if (hgt > ch) {
            hgt = ch;
            w = ch * ratio;
        }
        frame.style.width = w + "px";
        frame.style.height = hgt + "px";
        stage.style.width = w + "px";
        stage.style.height = hgt + "px";
        clampPan();
        resetView();
    }

    function applyView() {
        stage.style.transform = `translate(${view.panX}px, ${view.panY}px) scale(${view.scale})`;
        stage.style.setProperty("--ml-text-scale", String(1 / Math.max(1, view.scale)));
    }

    function clampAxis(pan, canvasSize, stageSize) {
        const diff = (stageSize - canvasSize) / 2;
        return diff >= 0 ? clamp(pan, -diff, diff) : clamp(pan, diff, -diff);
    }

    function clampPan() {
        const c = frame.getBoundingClientRect();
        const r = stage.getBoundingClientRect();
        view.panX = clampAxis(view.panX, c.width, r.width);
        view.panY = clampAxis(view.panY, c.height, r.height);
    }

    function zoomAt(clientX, clientY, factor) {
        const next = clamp(view.scale * factor, MIN_ZOOM, MAX_ZOOM);
        const ratio = next / view.scale;
        if (ratio === 1) return;
        const r = stage.getBoundingClientRect();
        view.panX += (clientX - (r.left + r.width / 2)) * (1 - ratio);
        view.panY += (clientY - (r.top + r.height / 2)) * (1 - ratio);
        view.scale = next;
        applyView();
        clampPan();
        applyView();
    }

    function resetView() {
        view.scale = 1;
        view.panX = 0;
        view.panY = 0;
        applyView();
    }

    function startPan(e) {
        const sx = e.clientX;
        const sy = e.clientY;
        const px = view.panX;
        const py = view.panY;
        stage.classList.add("ml-panning");
        function move(ev) {
            view.panX = px + (ev.clientX - sx);
            view.panY = py + (ev.clientY - sy);
            clampPan();
            applyView();
        }
        function up() {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            stage.classList.remove("ml-panning");
        }
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    }

    stage.addEventListener(
        "wheel",
        (e) => {
            // the selected box's text scrolls when it overflows, instead of zooming
            const field = e.target.closest?.(".ml-box.ml-selected .ml-field, .ml-box.ml-active .ml-field");
            if (field && field.scrollHeight > field.clientHeight + 1) return;
            e.preventDefault();
            zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.2 : 1 / 1.2);
        },
        { passive: false },
    );

    stage.addEventListener("pointerdown", (e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        startPan(e);
    });

    stage.addEventListener("dblclick", (e) => {
        if (e.target.closest(".ml-box")) return;
        resetView();
    });

    function updateBoxPosition(item) {
        const ref = canvasRefs.get(item.id);
        if (!ref) return;
        const [x1, y1, x2, y2] = item.bbox;
        ref.el.style.left = (x1 / state.width) * 100 + "%";
        ref.el.style.top = (y1 / state.height) * 100 + "%";
        ref.el.style.width = ((x2 - x1) / state.width) * 100 + "%";
        ref.el.style.height = ((y2 - y1) / state.height) * 100 + "%";
    }

    function syncListNums(item) {
        const ref = listRefs.get(item.id);
        if (!ref) return;
        ref.numInputs.forEach((inp, i) => {
            if (document.activeElement !== inp) inp.value = item.bbox[i];
        });
    }

    // a ready-made text style fills the caption; the words stay for the user to type
    function textStyleMenu(item, cls) {
        const menu = h("select", { class: cls, title: "Fill the caption with a text style. Words in CAPITALS spell best." }, [
            h("option", { value: "" }, ["Text style…"]),
            ...ML_TEXT_STYLES.map((s, i) => h("option", { value: String(i) }, [s.name])),
        ]);
        menu.addEventListener("change", () => {
            const picked = ML_TEXT_STYLES[Number(menu.value)];
            menu.value = "";
            if (!picked) return;
            item.caption = picked.caption;
            const box = canvasRefs.get(item.id);
            if (box?.caption) box.caption.value = item.caption;
            const row = listRefs.get(item.id);
            row?.showCaption();
            recordHistory();
            dropAbsentCharacterLists(item);
        });
        return menu;
    }

    function makeEditable(item, field) {
        const ta = h("textarea", { class: "ml-field", placeholder: field, readonly: "", spellcheck: "false" });
        ta.value = item[field] || "";
        ta.addEventListener("dblclick", () => {
            ta.readOnly = false;
            ta.focus();
        });
        ta.addEventListener("blur", () => {
            ta.readOnly = true;
        });
        ta.addEventListener("input", () => {
            item[field] = ta.value;
            recordHistory(`${field}:${item.id}`);
            const ref = listRefs.get(item.id);
            if (!ref) return;
            if (field === "caption") ref.showCaption();
            else if (ref.textInput && document.activeElement !== ref.textInput) {
                ref.textInput.value = ta.value;
                autoGrow(ref.textInput);
            }
        });
        if (field === "caption") ta.addEventListener("change", () => dropAbsentCharacterLists(item));
        return ta;
    }

    // snap guides
    const guideV = h("div", { class: "ml-guide ml-guide-v ml-hidden" });
    const guideH = h("div", { class: "ml-guide ml-guide-h ml-hidden" });
    const SNAP_PX = 6; // on screen

    function showGuides(x, y) {
        guideV.classList.toggle("ml-hidden", x === null);
        guideH.classList.toggle("ml-hidden", y === null);
        if (x !== null) guideV.style.left = (x / state.width) * 100 + "%";
        if (y !== null) guideH.style.top = (y / state.height) * 100 + "%";
    }

    function snapTargetsFor(item) {
        return mlSnapTargets(shownItems().filter((it) => it !== item).map((it) => it.bbox), state.width, state.height);
    }

    function startDrag(item, e, onEnd) {
        const ref = canvasRefs.get(item.id);
        const rect = stage.getBoundingClientRect();
        const scaleX = state.width / rect.width;
        const scaleY = state.height / rect.height;
        const sx = e.clientX;
        const sy = e.clientY;
        const [x1, y1, x2, y2] = item.bbox;
        const w = x2 - x1;
        const hgt = y2 - y1;
        let moved = false;
        const targets = snapTargetsFor(item);

        function move(ev) {
            const dx = (ev.clientX - sx) * scaleX;
            const dy = (ev.clientY - sy) * scaleY;
            if (!moved && Math.hypot(dx, dy) < 3) return;
            moved = true;
            ref.el.classList.add("ml-active");
            let nx1 = clamp(Math.round(x1 + dx), 0, state.width - w);
            let ny1 = clamp(Math.round(y1 + dy), 0, state.height - hgt);
            // edges and centre snap to the canvas and the other boxes; Alt places freely
            let gx = null;
            let gy = null;
            if (!ev.altKey) {
                const snapX = mlSnapOffset([nx1, nx1 + w / 2, nx1 + w], targets.x, SNAP_PX * scaleX);
                const snapY = mlSnapOffset([ny1, ny1 + hgt / 2, ny1 + hgt], targets.y, SNAP_PX * scaleY);
                if (snapX) [nx1, gx] = [clamp(Math.round(nx1 + snapX.delta), 0, state.width - w), snapX.at];
                if (snapY) [ny1, gy] = [clamp(Math.round(ny1 + snapY.delta), 0, state.height - hgt), snapY.at];
            }
            showGuides(gx, gy);
            item.bbox = [nx1, ny1, nx1 + w, ny1 + hgt];
            updateBoxPosition(item);
            syncListNums(item);
        }

        function up() {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            ref.el.classList.remove("ml-active");
            showGuides(null, null);
            if (moved) recordHistory();
            if (onEnd) onEnd(moved);
        }

        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    }

    // resize from any side or corner (`dir`); Shift keeps the shape
    function startResize(item, e, dir = "se") {
        e.stopPropagation();
        const ref = canvasRefs.get(item.id);
        const rect = stage.getBoundingClientRect();
        const scaleX = state.width / rect.width;
        const scaleY = state.height / rect.height;
        const sx = e.clientX;
        const sy = e.clientY;
        const [x1, y1, x2, y2] = item.bbox;
        ref.el.classList.add("ml-active");
        const targets = snapTargetsFor(item);

        function move(ev) {
            item.bbox = mlResizeBox([x1, y1, x2, y2], dir, (ev.clientX - sx) * scaleX, (ev.clientY - sy) * scaleY, {
                maxW: state.width,
                maxH: state.height,
                min: 16,
                keepAspect: ev.shiftKey,
            });
            // the edge being dragged snaps too (not while Shift keeps the shape, or with Alt)
            let gx = null;
            let gy = null;
            if (!ev.shiftKey && !ev.altKey) {
                const b = item.bbox;
                const xi = dir.includes("e") ? 2 : dir.includes("w") ? 0 : -1;
                const yi = dir.includes("s") ? 3 : dir.includes("n") ? 1 : -1;
                const snapEdge = (i, list, thr, other, lo, hi) => {
                    const r = mlSnapOffset([b[i]], list, thr);
                    const v = r && b[i] + r.delta;
                    if (r && (i === other + 2 ? v - b[other] >= 16 : b[other] - v >= 16) && v >= lo && v <= hi) {
                        b[i] = Math.round(v);
                        return r.at;
                    }
                    return null;
                };
                if (xi >= 0) gx = snapEdge(xi, targets.x, SNAP_PX * scaleX, xi === 2 ? 0 : 2, 0, state.width);
                if (yi >= 0) gy = snapEdge(yi, targets.y, SNAP_PX * scaleY, yi === 3 ? 1 : 3, 0, state.height);
            }
            showGuides(gx, gy);
            updateBoxPosition(item);
            syncListNums(item);
        }

        function up() {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            ref.el.classList.remove("ml-active");
            showGuides(null, null);
            recordHistory();
        }

        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    }

    function createBox(item) {
        const el = h("div", { class: "ml-box", dataset: { id: String(item.id) } });
        // the tag is a dropdown to change the item's type
        const tag = h(
            "select",
            { class: "ml-box-tag", title: "Item type" },
            LABELS.map((label) => h("option", { value: label }, [label])),
        );
        tag.value = item.label;
        tag.addEventListener("change", () => {
            item.label = tag.value;
            renderAll();
        });
        // the item's number, as the prompt counts them (regional LoRA "item N")
        const num = h("span", { class: "ml-box-tag ml-box-num", title: "Item number in the prompt" }, [`#${itemNumber(item)}`]);
        const clash = h("span", { class: "ml-box-tag ml-box-clash ml-hidden" }, ["\u26A0"]); // words that fight the box
        const head = h("div", { class: "ml-box-head", title: "Click: send this box behind the others. Drag: move it" }, [num, clash, tag]);
        el.appendChild(head);

        const caption = makeEditable(item, "caption");
        el.appendChild(caption);

        let text = null;
        if (item.label === "text") {
            text = makeEditable(item, "text");
            text.classList.add("ml-box-text");
            el.appendChild(text);
            // the style menu sits at the bottom of the box and shows while the box is selected
            const style = textStyleMenu(item, "ml-box-style");
            style.addEventListener("pointerdown", (ev) => {
                ev.stopPropagation();
                bringToFront(item.id);
                selectBox(item.id);
            });
            el.appendChild(style);
        }

        // delete button in the top-right corner
        const trash = h("button", { type: "button", class: "ml-box-trash", title: "Delete this box" });
        trash.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
        trash.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        trash.addEventListener("click", (ev) => {
            ev.stopPropagation();
            removeItem(item.id);
        });
        el.appendChild(trash);

        // duplicate button, left of the trash button
        const copy = h("button", { type: "button", class: "ml-box-copy", title: "Duplicate this box" });
        copy.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>';
        copy.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        copy.addEventListener("click", (ev) => {
            ev.stopPropagation();
            duplicateItem(item.id);
        });
        el.appendChild(copy);

        // hide button, left of the duplicate button
        const hide = h("button", { type: "button", class: "ml-box-hide", title: "Hide this box: it stays in the list but is left out of the prompt" });
        hide.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a18 18 0 0 1-3 3.7"/><path d="M6.6 6.6A17 17 0 0 0 2 12s4 7 10 7a10 10 0 0 0 5-1.3"/></svg>';
        hide.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        hide.addEventListener("click", (ev) => {
            ev.stopPropagation();
            setHidden(item, true);
        });
        el.appendChild(hide);

        // a handle on every side and corner
        for (const dir of ["n", "s", "e", "w", "ne", "nw", "se", "sw"]) {
            const handle = h("div", { class: `ml-box-handle ml-h-${dir}` });
            handle.addEventListener("pointerdown", (ev) => {
                if (ev.button !== 0) return;
                bringToFront(item.id);
                selectBox(item.id);
                startResize(item, ev, dir);
            });
            el.appendChild(handle);
        }

        el.addEventListener("pointerdown", (ev) => {
            if (ev.button !== 0) return;
            // the top bar's empty part: a click sends the box to the back, a drag moves it
            if (ev.target === head) {
                ev.preventDefault();
                startDrag(item, ev, (moved) => {
                    if (moved) {
                        bringToFront(item.id);
                        selectBox(item.id);
                    } else {
                        sendToBack(item.id);
                        if (selectedId === item.id) selectBox(null);
                    }
                });
                return;
            }
            if (ev.target.classList.contains("ml-box-handle")) return;
            if (ev.target === tag || (ev.target.tagName === "TEXTAREA" && !ev.target.readOnly)) {
                bringToFront(item.id);
                selectBox(item.id);
                return;
            }
            ev.preventDefault();
            // a drag moves the box (on top); a plain click drops it one layer, under the
            // next box beneath the pointer, so that box can be seen. The drop waits out a
            // double-click, which opens the box's text for editing instead.
            const at = { x: ev.clientX, y: ev.clientY };
            clearTimeout(lowerTimer);
            if (ev.detail >= 2) {
                bringToFront(item.id);
                selectBox(item.id);
                return;
            }
            startDrag(item, ev, (moved) => {
                if (moved) {
                    bringToFront(item.id);
                    selectBox(item.id);
                    return;
                }
                lowerTimer = setTimeout(() => lowerOneLayer(item.id, at), DOUBLE_CLICK_MS);
            });
        });

        if (item.id === selectedId) el.classList.add("ml-selected");
        canvasRefs.set(item.id, { el, caption, text, clash });
        updateBoxPosition(item);
        return el;
    }

    // the clicked box goes on top of the others, so its text can be
    // reached when boxes overlap. z-index stays 1..n (below the builder's modals).
    function applyStacking() {
        const ids = new Set(state.items.map((it) => it.id));
        stackOrder = stackOrder.filter((id) => ids.has(id));
        for (const it of state.items) if (!stackOrder.includes(it.id)) stackOrder.push(it.id);
        stackOrder.forEach((id, i) => {
            const ref = canvasRefs.get(id);
            if (ref) ref.el.style.zIndex = String(i + 1);
        });
    }

    // the box the keyboard shortcuts act on
    function selectBox(id) {
        selectedId = id;
        for (const [rid, ref] of canvasRefs) ref.el.classList.toggle("ml-selected", rid === id);
    }

    function bringToFront(id) {
        stackOrder = stackOrder.filter((x) => x !== id);
        stackOrder.push(id);
        applyStacking();
    }

    const DOUBLE_CLICK_MS = 260;
    let lowerTimer = null;

    // the box drops just under the next box beneath the point, which is then selected;
    // with nothing beneath it the box is only selected
    function lowerOneLayer(id, at) {
        const under = document.elementsFromPoint(at.x, at.y)
            .filter((el) => el.classList?.contains("ml-box") && stage.contains(el))
            .map((el) => Number(el.dataset.id));
        const below = under[under.indexOf(id) + 1];
        if (under.indexOf(id) < 0 || below === undefined) {
            selectBox(id);
            return;
        }
        stackOrder = stackOrder.filter((x) => x !== id);
        stackOrder.splice(stackOrder.indexOf(below), 0, id);
        applyStacking();
        selectBox(below);
    }

    function sendToBack(id) {
        stackOrder = stackOrder.filter((x) => x !== id);
        stackOrder.unshift(id);
        applyStacking();
    }

    function renderCanvas() {
        stage.textContent = "";
        stage.appendChild(bgEl);
        canvasRefs.clear();
        for (const item of shownItems()) stage.appendChild(createBox(item));
        stage.append(guideV, guideH);
        applyStacking();
    }

    // ----- list -----

    function createRow(item) {
        const row = h("div", { class: item.hidden ? "ml-item ml-item-off" : "ml-item", dataset: { id: String(item.id) } });
        // clicking anywhere on the row brings its box to the top of the canvas
        row.addEventListener("pointerdown", () => {
            if (item.hidden) return;
            bringToFront(item.id);
            selectBox(item.id);
        }, true);

        const top = h("div", { class: "ml-item-top" });
        const radios = LABELS.map((label) => {
            const id = `ml-${item.id}-${label}`;
            const radio = h("input", {
                type: "radio",
                name: `ml-label-${item.id}`,
                value: label,
                id,
                checked: item.label === label,
            });
            radio.addEventListener("change", () => {
                if (radio.checked) {
                    item.label = label;
                    renderAll();
                }
            });
            return h("label", { class: "ml-radio", for: id }, [radio, label]);
        });
        top.append(h("span", { class: "ml-item-num", title: item.hidden ? "Hidden: not in the prompt" : "Item number in the prompt" }, [item.hidden ? "off" : `#${itemNumber(item)}`]));
        top.append(...radios);
        if (item.sent) top.append(h("span", { class: "ml-item-sent", title: "From LoRA Forge: the next send, or Boxes from picture, replaces this box. Duplicate it to keep a copy." }, ["sent"]));

        const remove = h("button", { type: "button", class: "ml-remove", title: "Remove" }, ["\u00D7"]);
        remove.addEventListener("click", () => removeItem(item.id));
        // MOSS tags for this box, behind a toggle (lit when the list has entries)
        const fieldBtns = [];
        const fieldPanels = [];
        const fieldEditors = {}; // so a caption edit can take a departed character's tags out of view
        for (const [key, label, make] of [["tags", "Tags", chipEditor]]) {
            const btn = h("button", { type: "button", class: `ml-item-field ml-item-${key}`, "aria-pressed": "false" }, [label]);
            const editor = make(item[key], (list) => {
                item[key] = list;
                btn.classList.toggle("ml-has", list.length > 0);
                recordHistory(); // each tag change is its own undo step
            });
            const panel = h("div", { class: `ml-item-fieldpanel ml-item-${key}-panel` }, [h("span", { class: "ml-fld-label" }, [label]), editor.el]);
            const openKey = `${item.id}:${key}`;
            const show = (open) => {
                panel.classList.toggle("ml-hidden", !open);
                btn.setAttribute("aria-pressed", String(open));
                if (open) openFields.add(openKey);
                else openFields.delete(openKey);
            };
            show(openFields.has(openKey) || item[key].length > 0);
            btn.classList.toggle("ml-has", item[key].length > 0);
            btn.addEventListener("click", () => show(panel.classList.contains("ml-hidden")));
            fieldBtns.push(btn);
            fieldPanels.push(panel);
            fieldEditors[key] = { editor, btn };
        }
        const hide = h("button", { type: "button", class: "ml-item-field ml-item-hide", title: item.hidden ? "Put this box back in the prompt" : "Leave this box out of the prompt without deleting it" }, [item.hidden ? "Show" : "Hide"]);
        hide.classList.toggle("ml-has", !!item.hidden);
        hide.addEventListener("click", () => setHidden(item, !item.hidden));
        top.append(...fieldBtns, hide, remove);
        row.appendChild(top);

        // a character's caption is written in three parts; the box on the canvas shows it whole
        const caption = h("textarea", { class: "ml-item-caption", placeholder: "caption", rows: "1" });
        const parts = { doing: caption };
        const isCharacter = item.label === "character";
        const showCaption = () => {
            const said = isCharacter ? mlSplitCaption(item.caption) : { doing: item.caption }; // characters.js
            for (const [key, el] of Object.entries(parts)) {
                if (document.activeElement === el) continue; // not under the user's cursor
                el.value = said[key];
                autoGrow(el);
            }
        };
        if (isCharacter) {
            const targets = h("datalist", { id: `ml-look-${item.id}` });
            parts.expression = h("input", { type: "text", placeholder: "happy, brows raised, wide smile" });
            parts.looking = h("input", { type: "text", placeholder: "another character, a thing, or the viewer", list: targets.id });
            parts.looking.addEventListener("focus", () => targets.replaceChildren(...mlLookTargets(state.items, item).map((value) => h("option", { value }))));
            caption.placeholder = "who they are and what they do, hold or touch";
            const field = (label, ...els) => h("label", { class: "ml-item-part" }, [h("span", { class: "ml-fld-label" }, [label]), ...els]);
            row.append(field("Doing", caption), field("Expression", parts.expression), field("Looking at", parts.looking, targets));
        } else row.appendChild(caption);
        for (const [key, el] of Object.entries(parts)) {
            el.addEventListener("input", () => {
                item.caption = isCharacter ? mlJoinCaption({ doing: caption.value, expression: parts.expression.value, looking: parts.looking.value }) : caption.value;
                recordHistory(`${key}:${item.id}`);
                autoGrow(el);
                const ref = canvasRefs.get(item.id);
                if (ref && document.activeElement !== ref.caption) ref.caption.value = item.caption;
            });
            el.addEventListener("change", () => dropAbsentCharacterLists(item));
            el.addEventListener("blur", showCaption); // as it will be split next time
        }
        showCaption();
        const clash = h("div", { class: "ml-clash", role: "status" });
        row.appendChild(clash);
        row.append(...fieldPanels);
        addGrowable(caption);

        let textInput = null;
        if (item.label === "text") {
            // the words drawn in the image: edited most, so a tall box that scrolls and can be dragged taller
            textInput = h("textarea", { class: "ml-item-text", placeholder: "text", rows: "6", value: item.text });
            textInput.addEventListener("input", () => {
                item.text = textInput.value;
                recordHistory(`text:${item.id}`);
                const ref = canvasRefs.get(item.id);
                if (ref?.text && document.activeElement !== ref.text) ref.text.value = textInput.value;
            });
            row.appendChild(textInput);

            row.appendChild(textStyleMenu(item, "ml-item-style"));
        }

        const placeholders = ["x1", "y1", "x2", "y2"];
        const nums = h("div", { class: "ml-item-nums" });
        const numInputs = item.bbox.map((value, i) => {
            const inp = h("input", { type: "number", class: "ml-num", placeholder: placeholders[i], value });
            inp.addEventListener("input", () => {
                const v = parseFloat(inp.value);
                if (!Number.isNaN(v)) {
                    item.bbox[i] = v;
                    updateBoxPosition(item);
                    recordHistory(`bbox:${item.id}`);
                }
            });
            // on leaving the field, put corners in order and the box inside the canvas
            inp.addEventListener("change", () => {
                item.bbox = mlFixBox(item.bbox, state.width, state.height, 16);
                numInputs.forEach((n, j) => (n.value = item.bbox[j]));
                updateBoxPosition(item);
                recordHistory(`bbox:${item.id}`);
            });
            nums.appendChild(inp);
            return inp;
        });
        row.appendChild(nums);

        listRefs.set(item.id, { row, captionInput: caption, showCaption, textInput, numInputs, fieldEditors, clash });
        return row;
    }

    // once an edit to a box caption is done: a character no longer named there takes its tags along
    function dropAbsentCharacterLists(item) {
        const next = mlDropAbsentTags(item.caption, item.tags, charState.characters);
        if (next.length === item.tags.length) return;
        item.tags = next;
        const fields = listRefs.get(item.id)?.fieldEditors || {};
        for (const [key, f] of Object.entries(fields)) {
            f.editor.set(item[key]);
            f.btn.classList.toggle("ml-has", item[key].length > 0);
        }
        recordHistory();
    }

    function renderList() {
        listEl.textContent = "";
        listRefs.clear();
        pruneGrowables();
        for (const item of state.items) listEl.appendChild(createRow(item));
        const shown = shownItems().length;
        boxesCount.textContent = shown === state.items.length ? ` ${shown}` : ` ${shown} of ${state.items.length}`;
    }

    function renderAll() {
        renderList();
        renderCanvas();
        renderCastCards(); // "in box #N"
        recordHistory();
    }

    // undo / redo
    function updateUndoButtons() {
        undoBtn.disabled = !undoHistory.canUndo();
        redoBtn.disabled = !undoHistory.canRedo();
    }

    function restoreItems(snap) {
        if (snap === null) return;
        restoring = true;
        const saved = JSON.parse(snap);
        state.items = saved.items;
        state.summary = saved.summary;
        showSummary();
        if (saved.width !== state.width || saved.height !== state.height) {
            setPinned(true);
            widthInput.value = saved.width;
            heightInput.value = saved.height;
            state.width = saved.width;
            state.height = saved.height;
            fitStage();
        }
        idCounter = Math.max(idCounter, ...state.items.map((it) => it.id));
        if (!shownItems().some((it) => it.id === selectedId)) selectedId = null;
        renderAll();
        restoring = false;
        updateUndoButtons();
    }

    undoBtn.addEventListener("click", () => restoreItems(undoHistory.undo()));
    redoBtn.addEventListener("click", () => restoreItems(undoHistory.redo()));

    // a new box of one type, stepped down-right of the last one so boxes don't pile up; with a character,
    // "(ABBR)" opens its caption, it takes their tags, and their line joins the Summary caption
    function addBox(label, c = null) {
        // the blank box the builder opens with gives way to the first real one
        const only = state.items.length === 1 ? state.items[0] : null;
        if (only && !only.caption.trim() && !only.text.trim() && !only.tags.length) state.items = [];
        const item = newItem();
        item.label = label;
        const step = Math.round(Math.min(state.width, state.height) * 0.05);
        const k = state.items.length % 8;
        item.bbox = mlMoveBox(item.bbox, k * step, k * step, state.width, state.height);
        if (c) {
            item.caption = `(${c.abbr})`;
            item.tags = mlMergeList([], c.tags || [], ML_MAX_TAGS);
        }
        state.items.push(item);
        selectedId = item.id; // the next Into box goes here
        bringToFront(item.id);
        const lineAdded = c ? addCharacterLine(c) : false;
        renderAll(); // one undo step
        const n = itemNumber(item);
        if (c) charMessage(`Made box #${n} for (${c.abbr})${lineAdded ? " and added its line to the caption" : ""}.`);
    }

    function removeItem(id) {
        const index = state.items.findIndex((it) => it.id === id);
        if (index >= 0) state.items.splice(index, 1);
        if (state.items.length === 0) state.items.push(newItem());
        renderAll();
    }

    // copy a box (type, caption, text, size), offset so it doesn't sit on top
    function duplicateItem(id) {
        const index = state.items.findIndex((it) => it.id === id);
        if (index < 0) return;
        const src = state.items[index];
        const [x1, y1, x2, y2] = src.bbox;
        const w = x2 - x1;
        const ht = y2 - y1;
        const off = Math.max(16, Math.round(Math.min(state.width, state.height) * 0.04));
        const nx1 = clamp(x1 + off, 0, Math.max(0, state.width - w));
        const ny1 = clamp(y1 + off, 0, Math.max(0, state.height - ht));
        const { sent, ...rest } = src; // a copy is the user's own, even of a sent box
        const copy = { ...rest, tags: [...src.tags], id: ++idCounter, // own lists
            bbox: [nx1, ny1, nx1 + w, ny1 + ht] };
        state.items.splice(index + 1, 0, copy);
        selectedId = copy.id; // the copy is the one the keys move next
        bringToFront(copy.id);
        renderAll();
    }

    function clearItems() {
        state.items = [newItem()];
        renderAll();
    }

    // ----- inputs -----

    // default to the txt2img resolution until the user sets one here
    let resPinned = false;

    // every change of the follow state goes through here, so the marker is always right
    function setPinned(pinned) {
        resPinned = pinned;
        followMark.textContent = pinned ? "pinned" : "following txt2img";
        followMark.classList.toggle("ml-pinned", pinned);
        followBtn.classList.toggle("ml-hidden", !pinned);
    }
    setPinned(false);
    followBtn.addEventListener("click", () => {
        setPinned(false);
        syncFromTxt2img();
    });

    function syncFromTxt2img() {
        if (resPinned) return;
        const w = mlSnap16(parseInt(t2i_width.value, 10)); // txt2img allows multiples of 8; the prompt needs 16
        const hgt = mlSnap16(parseInt(t2i_height.value, 10));
        if (w === null || hgt === null || (w === state.width && hgt === state.height)) return;
        resizeLayout(w, hgt);
    }

    // a new size: the boxes move and scale with the picture, so the layout stays the same
    function resizeLayout(w, h) {
        for (const item of state.items) {
            item.bbox = mlScaleBox(item.bbox, state.width, state.height, w, h);
        }
        state.width = w;
        state.height = h;
        widthInput.value = w;
        heightInput.value = h;
        fitStage();
        renderCanvas();
        state.items.forEach(syncListNums);
        recordHistory();
    }

    // a typed size counts once it is finished (Enter, or leaving the field), not digit by digit.
    // The prompt needs multiples of 16, so 1000 becomes 1008 (it would fail at Send)
    for (const input of [widthInput, heightInput]) {
        input.addEventListener("input", () => setPinned(true));
        input.addEventListener("change", () => {
            resizeLayout(mlSnap16(parseInt(widthInput.value, 10)) ?? state.width, mlSnap16(parseInt(heightInput.value, 10)) ?? state.height);
        });
    }

    // swap width and height
    swapResBtn.addEventListener("click", () => {
        setPinned(true);
        resizeLayout(state.height, state.width);
    });

    setResBtn.addEventListener("click", () => {
        const mp = parseFloat(mpInput.value);
        if (!(mp > 0)) return;
        setPinned(true);
        const [aw, ah] = arSelect.value.split(":").map(Number);
        const area = mp * MP_PIXELS;
        const w = Math.sqrt((area * aw) / ah);
        resizeLayout(round16(w), round16(area / w));
    });

    sumCaption.addEventListener("input", () => {
        state.summary.caption = sumCaption.value;
        autoGrow(sumCaption);
        recordHistory("summary:caption");
    });
    sumMeta.addEventListener("input", () => {
        state.summary.meta = sumMeta.value;
        recordHistory("summary:meta");
    });
    sumExtra.addEventListener("input", () => {
        state.summary.extra = sumExtra.value;
        autoGrow(sumExtra);
        recordHistory("summary:extra");
    });

    clearBtn.addEventListener("click", clearItems);

    // ----- submit -----

    // `forPrompt` leaves the hidden boxes out; a saved layout keeps them, marked
    function buildJson(forPrompt = false) {
        const meta = state.summary.meta
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        const summary = {};
        if (meta.length) summary.meta = meta;
        summary.canvas = state.summary.canvas;
        summary.caption = state.summary.caption;
        return {
            width: state.width,
            height: state.height,
            bbox_coord_space: "abs",
            bbox_format: "xyxy",
            summary,
            items: (forPrompt ? shownItems() : state.items).map((item) => {
                const out = { label: item.label, caption: item.caption, bbox: item.bbox.map((n) => Math.round(n)) };
                if (item.label === "text") out.text = item.text;
                if (item.tags.length) out.tags = item.tags; // MOSS reads these per box
                if (item.hidden) out.hidden = true;
                return out;
            }),
        };
    }

    function validate() {
        root.querySelectorAll(".ml-invalid").forEach((el) => {
            el.classList.remove("ml-invalid");
        });
        const invalid = [];

        if (!shownItems().length) {
            sendMessage("Every box is hidden. Show at least one (Boxes tab) to send.", true);
            return false;
        }
        if (state.summary.caption.trim() === "") invalid.push(sumCaption);

        for (const item of shownItems()) {
            const list = listRefs.get(item.id);
            const canvas = canvasRefs.get(item.id);

            if (item.caption.trim() === "") {
                if (list) invalid.push(list.captionInput);
                if (canvas) invalid.push(canvas.caption);
            }
            if (item.label === "text" && item.text.trim() === "") {
                if (list?.textInput) invalid.push(list.textInput);
                if (canvas?.text) invalid.push(canvas.text);
            }
        }

        invalid.forEach((el) => {
            el.classList.add("ml-invalid");
        });
        return invalid.length === 0;
    }

    // true once the prompt and size are in; `lora` is a tag to add unless the prompt has that LoRA already
    function submit(which, lora = "") {
        if (!validate()) return false;
        let prompt = null;

        try {
            prompt = mlCompilePrompt(JSON.stringify(buildJson(true)));
        } catch (e) {
            alert(e);
            return false;
        }

        if (state.summary.extra.trim() !== "") {
            prompt += "\n" + state.summary.extra;
        }
        if (lora && !prompt.includes(lora.slice(0, lora.lastIndexOf(":") + 1))) prompt += "\n" + lora;

        const promptEl = which === "t2i" ? t2i_prompt : i2i_prompt;
        const widthEl = which === "t2i" ? t2i_width : i2i_width;
        const heightEl = which === "t2i" ? t2i_height : i2i_height;

        promptEl.value = prompt.replaceAll("\n", " ");
        widthEl.value = state.width;
        heightEl.value = state.height;
        updateInput(promptEl);
        updateInput(widthEl);
        updateInput(heightEl);
        sendMessage("");
        if (which === "t2i") setPinned(false); // sizes match again, resume following txt2img

        if (which === "t2i") switch_to_txt2img();
        else {
            switch_to_img2img();
            sendImageToImg2img();
        }
        return true;
    }

    // a box marked as missing clears once it has something in it (its twin on the canvas or in the list too)
    root.addEventListener("input", () => {
        root.querySelectorAll("textarea.ml-invalid, input.ml-invalid").forEach((el) => {
            if (el.value.trim() !== "") el.classList.remove("ml-invalid");
        });
    });

    sendT2I.addEventListener("click", submitPlain);
    sendDepth.addEventListener("click", submitDepth);
    sendI2I.addEventListener("click", () => submit("i2i"));

    // ----- init -----

    // open blank; Restore last session brings back the layout saved before this page
    // loaded (read once here, so autosaves made since don't change what it restores)
    const lastSession = mlSavedLayout(storeGet(LAYOUT_KEY));
    restoreBtn.disabled = !lastSession;
    restoreBtn.addEventListener("click", () => {
        if (!lastSession) return;
        const meta = lastSession.summary.meta.trim();
        selectedId = null;
        loadDraft({ ...lastSession, summary: { ...lastSession.summary, meta: meta ? [meta] : [] }, extra: lastSession.summary.extra }); // renders, and is one undo step
    });
    renderAll();
    undoHistory.reset(itemsSnapshot()); // the starting boxes are not an undo step
    updateUndoButtons();
    syncFromTxt2img();

    // keyboard shortcuts while the MOSS Layout is showing and no field is being typed in
    stage.addEventListener("pointerdown", (ev) => {
        if (ev.button === 0 && !ev.target.closest(".ml-box")) selectBox(null);
    });

    function isTyping(t) {
        if (t.isContentEditable || t.tagName === "SELECT") return true;
        if (t.tagName === "TEXTAREA") return !t.readOnly;
        if (t.tagName === "INPUT") return !["radio", "checkbox", "range", "button", "file"].includes(t.type);
        return false;
    }

    let lastPointerInPanel = false; // where the last click was, side panel or elsewhere
    document.addEventListener("pointerdown", (ev) => (lastPointerInPanel = side.contains(ev.target)), true);

    // Ctrl+V with an image on the clipboard: the tab is open, no window is up, and the focus is not in a text field
    document.addEventListener("paste", (ev) => {
        if (!root.isConnected || root.offsetParent === null) return;
        if (!modal.classList.contains("ml-hidden") || !loraModal.classList.contains("ml-hidden") || !whoModal.classList.contains("ml-hidden")) return;
        const t = ev.target;
        if (!(t === document.body || root.contains(t)) || isTyping(t)) return;
        const file = [...(ev.clipboardData?.items ?? [])].filter((it) => it.kind === "file").map((it) => it.getAsFile()).find(isImageFile);
        if (!file) return;
        ev.preventDefault();
        loadBackground(file, loadImageBtn);
    });

    document.addEventListener("keydown", (ev) => {
        if (!root.isConnected || root.offsetParent === null) return;
        if (ev.key === "Escape" && !charPickMenu.classList.contains("ml-hidden")) {
            closeCharPick();
            addCharBtn.focus();
            ev.preventDefault();
            return;
        }
        // Esc closes an open window, even while typing in it
        if (ev.key === "Escape" && !loraModal.classList.contains("ml-hidden")) {
            closeLoraPicker();
            ev.preventDefault();
            return;
        }
        if (ev.key === "Escape" && !modal.classList.contains("ml-hidden")) {
            closeDialog();
            ev.preventDefault();
            return;
        }
        if (!modal.classList.contains("ml-hidden") || !loraModal.classList.contains("ml-hidden") || !whoModal.classList.contains("ml-hidden")) return;
        const t = ev.target;
        if (!(t === document.body || root.contains(t)) || isTyping(t)) return;
        const ctrl = ev.ctrlKey || ev.metaKey;
        const key = ev.key.toLowerCase();
        // after a click in the side panel (a button, a tag ✕, which may
        // vanish and leave the focus on the page), Delete / arrows / Ctrl+D must not act on the canvas box
        const fromPanel = side.contains(t) || (t === document.body && lastPointerInPanel);
        const item = fromPanel ? null : state.items.find((it) => it.id === selectedId);

        if (ctrl && key === "z") {
            restoreItems(ev.shiftKey ? undoHistory.redo() : undoHistory.undo());
        } else if (ctrl && key === "y") {
            restoreItems(undoHistory.redo());
        } else if (ctrl && key === "d" && item) {
            duplicateItem(item.id);
        } else if (ev.key === "Delete" && item && !ctrl) {
            selectedId = null;
            removeItem(item.id);
        } else if (ev.key === "Escape" && selectedId !== null) {
            selectBox(null);
        } else if (ev.key.startsWith("Arrow") && item && !ctrl) {
            const step = ev.shiftKey ? 64 : 8;
            const dx = ev.key === "ArrowLeft" ? -step : ev.key === "ArrowRight" ? step : 0;
            const dy = ev.key === "ArrowUp" ? -step : ev.key === "ArrowDown" ? step : 0;
            item.bbox = mlMoveBox(item.bbox, dx, dy, state.width, state.height);
            updateBoxPosition(item);
            syncListNums(item);
            recordHistory(`move:${item.id}`);
        } else {
            return;
        }
        ev.preventDefault();
    });
    addGrowable(charDesc); // characters
    setAdvOpen(storeGet("ml-char-adv-open") === "1");
    showTab(storeGet("ml-side-tab") || "boxes");
    renderCastCards();
    setDrawerOpen(drawerOpen);
    loadCharFiles();
    fitStage();
    requestAnimationFrame(fitStage);
    // re-read txt2img's resolution each time this tab is shown
    if (window.IntersectionObserver)
        new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) syncFromTxt2img();
        }).observe(tab);
    if (window.ResizeObserver) new ResizeObserver(fitStage).observe(canvasSection);

    // ----- inbox: a layout sent from another app (LoRA Forge), saved to JSONscenes first -----
    // a layout's main caption and Extra, with the LoRA loaded here and its trigger words kept
    function withLoadedLora(draft) {
        const old = state.summary;
        const tags = mlLoraTags(old.caption).filter((t) => !draft.summary.caption.includes(t)).join(" "); // a tag can sit in the main caption too
        const caption = [draft.summary.caption.trim(), tags].filter(Boolean).join("\n");
        return {
            caption: mlPrependTriggerLine(caption, mlLoadedTriggers(`${old.extra} ${tags}`, old.caption, knownTriggers())), // fields.js
            extra: [old.extra.trim(), draft.extra || ""].filter(Boolean).join("\n"),
        };
    }

    let inboxBusy = false;
    async function checkInbox() {
        if (inboxBusy) return;
        inboxBusy = true;
        try {
            const res = await fetch("/moss_layout/inbox");
            if (!res.ok) return;
            const { pending } = await res.json();
            if (!pending) return;
            const data = await sceneRequest(`/file?path=${encodeURIComponent(pending.scene)}`);
            const draft = mlDecompilePrompt(data.content, NaN, NaN);
            const old = state.summary;
            let { caption, extra } = pending.keep_lora ? withLoadedLora(draft) : { caption: draft.summary.caption, extra: draft.extra || "" };
            if (pending.keep_characters) caption = mlKeepCharacterLines(caption, old.caption); // characters.js
            const abbrs = mlLoadedAbbrs(old.caption, charState.characters);
            const keep = (it) => (keepMineInput.checked && !it.sent) || (pending.keep_characters && mlIsCharacterBox(it, abbrs));
            const items = mlMergeSent(state.items, state.width, state.height, draft.items, draft.width, draft.height, keep); // editing.js
            loadDraft({ ...draft, summary: { ...draft.summary, caption }, extra, items });
            currentScene = data.path;
            if (pending.image) {
                // already at the layout's size: setBackground, not loadBackground, so the canvas stays as sent
                const blob = await (await fetch(pending.image)).blob();
                setBackground(blob, URL.createObjectURL(blob));
            } else setBackground(null);
            openThisTab();
            promptMessage(`Loaded ${data.path} from LoRA Forge`);
        } catch (e) {
            console.error("[MOSS Layout] inbox:", e);
            promptMessage(`Couldn't load the layout from LoRA Forge: ${e.message}`, true);
        } finally {
            inboxBusy = false;
        }
    }
    // ----- boxes from the reference image, made by LoRA Forge in the background -----
    function boxesMessage(text, isError = false) {
        boxesMsg.textContent = text;
        boxesMsg.classList.toggle("ml-char-error", isError);
    }

    function setBoxesBusy(busy) {
        boxesBusy = busy;
        boxesBtn.disabled = recheckBtn.disabled = busy || !bgFile;
        boxesStop.classList.toggle("ml-hidden", !busy);
        boxesStop.disabled = false;
    }

    async function boxesRequest(path = "", body) {
        const res = await fetch(`/moss_layout/boxes${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (res.status === 404) throw new Error("restart Forge to finish installing this button");
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `HTTP ${res.status}`);
        return data;
    }

    // the boxes are placed by their share of the picture, so the size set here stays
    function applyBoxes(layout, picked) {
        const draft = mlDecompilePrompt(JSON.stringify(layout), NaN, NaN);
        const { width, height } = state;
        const made = mlTagNamed(draft.items, picked, ML_MAX_TAGS).map((it) => ({ ...it, bbox: mlScaleBox(it.bbox, draft.width, draft.height, width, height) }));
        const stay = keepCharsInput.checked ? mlKeptAbbrs(state.items, state.summary.caption, charState.characters, made) : [];
        const keep = (it) => !it.sent && (keepMineInput.checked || stay.some((a) => mlCaptionHas(it.caption, a)));
        const items = mlMergeSent(state.items, width, height, made, width, height, keep);
        let { caption, extra } = withLoadedLora(draft);
        const lines = mlCharacterLines(state.summary.caption).filter((l) => stay.some((a) => mlCaptionHas(l, a)));
        caption = mlKeepCharacterLines(caption, lines.join("\n"));
        selectedId = null;
        loadDraft({ ...draft, width, height, summary: { ...draft.summary, caption }, extra, items });
    }

    function applyRecheck(layout) {
        const draft = mlDecompilePrompt(JSON.stringify(layout), NaN, NaN);
        selectedId = null;
        const { width, height, summary } = state;
        const meta = summary.meta.trim();
        loadDraft({ width, height, summary: { ...summary, meta: meta ? [meta] : [], caption: draft.summary.caption }, extra: summary.extra, items: mlMergeRecheck(state.items, draft.items) });
    }

    // ask who the people are; gives { picks, picked, file }, or null when stopped. `watch` ends it when the run does
    function askWho(people, watch) {
        whoPicture.textContent = "";
        whoPicture.appendChild(h("div", { class: "ml-who-frame" }, [
            h("img", { src: bgEl.src, alt: "" }),
            ...people.filter((p) => p.box).map((p) => {
                const [x1, y1, x2, y2] = p.box.map((v) => v * 100);
                return h("div", { class: "ml-who-box", style: { left: `${x1}%`, top: `${y1}%`, width: `${x2 - x1}%`, height: `${y2 - y1}%` } }, [h("span", {}, [String(p.n)])]);
            }),
        ]));
        let characters = [];
        const selects = people.map(() => h("select", {}));
        whoRows.textContent = "";
        people.forEach((p, i) => whoRows.appendChild(h("label", { class: "ml-who-row" }, [h("span", {}, [`${p.n}. ${p.name}`]), selects[i]])));
        const say = (text, isError = false) => {
            whoMsg.textContent = text;
            whoMsg.classList.toggle("ml-char-error", isError);
        };
        const fill = () => selects.forEach((sel) => {
            sel.textContent = "";
            sel.appendChild(h("option", { value: "" }, ["Unknown"]));
            for (const kind of ["man", "woman"]) sel.appendChild(h("option", { value: `unknown ${kind}` }, [`Unknown ${kind}`]));
            characters.forEach((c, i) => sel.appendChild(h("option", { value: `#${i}` }, [`(${c.abbr}) ${c.name}`])));
        });
        const openList = async () => {
            const name = whoFile.value;
            characters = [];
            say("");
            fill();
            if (!name) return;
            try {
                const data = await charRequest(`/file?name=${encodeURIComponent(name)}`);
                if (whoFile.value !== name) return; // another list was picked meanwhile
                characters = data.characters;
                fill();
            } catch (e) {
                say(e.message, true);
            }
        };
        whoFile.textContent = "";
        whoFile.appendChild(h("option", { value: "" }, ["Choose character list"]));
        fill();
        say("");
        charRequest("/files").then(({ files }) => {
            for (const f of files) whoFile.appendChild(h("option", { value: f }, [f]));
            // only a list that is already open in Cast is chosen for you, so no personal names show by themselves
            if (charState.file && files.includes(charState.file)) whoFile.value = charState.file;
            return openList();
        }).catch((e) => say(e.message, true));

        openThisTab();
        whoModal.classList.remove("ml-hidden");
        whoGo.focus();
        return new Promise((resolve) => {
            const close = (answer) => {
                clearInterval(timer);
                whoModal.classList.add("ml-hidden");
                whoPicture.textContent = "";
                whoGo.onclick = whoStop.onclick = whoFile.onchange = null;
                resolve(answer);
            };
            const timer = setInterval(async () => {
                if (!(await watch())) close(null);
            }, 5000);
            whoFile.onchange = openList;
            whoStop.onclick = () => {
                boxesStop.click();
                close(null);
            };
            whoGo.onclick = () => {
                const picks = {};
                const picked = [];
                people.forEach((p, i) => {
                    const v = selects[i].value;
                    if (!v) return;
                    if (!v.startsWith("#")) return void (picks[p.n] = { unknown: v });
                    const c = characters[Number(v.slice(1))];
                    picks[p.n] = { abbr: c.abbr, name: c.name, description: c.description };
                    if (!picked.includes(c)) picked.push(c);
                });
                close({ picks, picked, file: whoFile.value });
            };
        });
    }

    async function makeBoxes(recheck) {
        if (boxesBusy || !bgFile || (recheck && !validate())) return;
        const file = bgFile;
        const sent = recheck ? JSON.stringify(buildJson(true)) : "";
        setBoxesBusy(true);
        boxesMessage("Making room for LoRA Forge…");
        try {
            const { id } = await boxesRequest("", {
                image: await readDataUrl(file),
                omit: omitInputs.filter((o) => o.input.checked).map((o) => o.input.value),
                canvas: boxesCanvas.value,
                think: boxesThink.checked,
                who: boxesWho.checked,
                ...(recheck ? { recheck: buildJson(true) } : {}),
            });
            let s;
            let who = { picked: [], file: "" };
            do {
                await new Promise((r) => setTimeout(r, 1000));
                s = await boxesRequest();
                if (s.id !== id) throw new Error("another run took its place");
                if (s.running) boxesMessage(s.line);
                if (s.who) {
                    const waiting = () => boxesRequest().then((now) => now.id === id && !!now.who, () => true); // one lost answer isn't the end
                    try {
                        const answer = await askWho(s.who, waiting);
                        if (!answer) continue; // stopped: the next look says so
                        who = answer;
                        await boxesRequest("/who", { id, picks: answer.picks });
                    } catch (e) {
                        boxesRequest("/stop", {}).catch(() => {}); // or it would wait for names, and Generate for it
                        throw e;
                    }
                }
            } while (s.running);
            if (s.error === "stopped") return boxesMessage("Stopped. Nothing was changed.");
            if (s.error) throw new Error(s.error);
            if (bgFile !== file) throw new Error("the picture was changed meanwhile, so its boxes were not loaded");
            if (recheck && JSON.stringify(buildJson(true)) !== sent) throw new Error("the layout was changed meanwhile, so it was left alone");
            if (recheck) applyRecheck(s.layout);
            else {
                // the Cast tab shows who is in which box, so open the list the names came from
                if (who.picked.length && charState.file !== who.file && editingAbbr === null) await openCharFile(who.file);
                applyBoxes(s.layout, who.picked);
            }
            const missed = s.unplaced ? ` ${s.unplaced} piece(s) of text could not be placed.` : "";
            boxesMessage((recheck ? "Text rechecked." : `Boxed ${s.layout.items.length} thing(s).`) + missed);
        } catch (e) {
            boxesMessage(`${recheck ? "Couldn't recheck the text" : "Couldn't make the boxes"}: ${e.message}`, true);
        } finally {
            setBoxesBusy(false);
        }
    }
    boxesBtn.addEventListener("click", () => makeBoxes(false));
    recheckBtn.addEventListener("click", () => makeBoxes(true));
    boxesStop.addEventListener("click", () => {
        boxesStop.disabled = true;
        boxesRequest("/stop", {}).catch((e) => boxesMessage(`Couldn't stop: ${e.message}`, true));
    });

    boxesWho.checked = storeGet("ml-boxes-who") !== "0";
    boxesWho.addEventListener("change", () => storeSet("ml-boxes-who", boxesWho.checked ? "1" : "0"));
    for (const [input, key] of [[keepLoraInput, "ml-keep-lora"], [keepCharsInput, "ml-keep-characters"]]) {
        input.checked = storeGet(key) !== "0"; // on until switched off
        input.addEventListener("change", () => storeSet(key, input.checked ? "1" : "0"));
    }
    keepMineInput.checked = storeGet("ml-keep-mine") === "1";
    keepMineInput.addEventListener("change", () => storeSet("ml-keep-mine", keepMineInput.checked ? "1" : "0"));
    setInterval(checkInbox, 3000);
});
