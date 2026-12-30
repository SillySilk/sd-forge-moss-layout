// caption text for the MOSS Layout's Characters section (used by main.js)

function mlCaptionLine(c) {
    return `(${c.abbr}) ${c.name}, ${c.description}`;
}

function mlCaptionHas(caption, abbr) {
    return caption.toLowerCase().includes(`(${abbr.toLowerCase()})`);
}

// the caption with the character's line added on a new line, or null if it is already there
function mlAppendCharacter(caption, c) {
    if (mlCaptionHas(caption, c.abbr)) return null;
    const head = caption.trimEnd();
    return head ? `${head}\n${mlCaptionLine(c)}` : mlCaptionLine(c);
}

// a box caption with "(ABBR)" put at the start, or null if it already names the character
function mlAddAbbr(caption, abbr) {
    if (mlCaptionHas(caption, abbr)) return null;
    const rest = caption.trim();
    return rest ? `(${abbr}) ${rest}` : `(${abbr})`;
}

// the caption lines that load a character: "(MR) Mira Reed, green scarf"
function mlCharacterLines(caption) {
    return String(caption || "").split("\n").map((l) => l.trim()).filter((l) => /^\([A-Za-z0-9]{1,5}\)\s+\S/.test(l));
}

// a new caption with the old caption's character lines added below it, skipping any already there
function mlKeepCharacterLines(caption, oldCaption) {
    return mlCharacterLines(oldCaption).reduce((text, line) => {
        if (mlCaptionHas(text, line.slice(1, line.indexOf(")")))) return text;
        const head = text.trimEnd();
        return head ? `${head}\n${line}` : line;
    }, String(caption || ""));
}

// the initials of every character that is loaded: the open list's, and those with a line in the caption
function mlLoadedAbbrs(caption, characters) {
    return [...characters.map((c) => c.abbr), ...mlCharacterLines(caption).map((l) => l.slice(1, l.indexOf(")")))];
}

// a character's line without what they wore in the last picture ("They wear ..."), which Boxes from picture adds
function mlWithoutOutfit(line, characters) {
    const saved = characters.map(mlCaptionLine).find((l) => line.startsWith(l) && /^\.?\s+They (wear|are) /.test(line.slice(l.length)));
    return saved || line;
}

// what stays of a layout when a new picture is loaded. LoRA: its tags, Extra and trigger words. Characters: their
// lines, and their boxes with only their initials and tags. Mine: the boxes drawn here, whole. The rest was about the old picture.
function mlKeepForNewPicture(layout, keep, characters, knownTriggers) {
    const old = layout.summary;
    const abbrs = mlLoadedAbbrs(old.caption, characters);
    const lines = keep.characters ? mlCharacterLines(old.caption).map((l) => mlWithoutOutfit(l, characters)) : [];
    const tags = keep.lora ? mlLoraTags(old.caption) : [];
    const body = [...lines, tags.filter((t) => !lines.some((l) => l.includes(t))).join(" ")].filter(Boolean).join("\n");
    const triggers = keep.lora ? mlLoadedTriggers(`${old.extra} ${tags.join(" ")}`, old.caption, knownTriggers) : "";
    const items = [];
    for (const it of layout.items) {
        const named = [...new Set(abbrs)].filter((a) => mlCaptionHas(it.caption || "", a));
        if (keep.mine && !it.sent && ((it.caption || "").trim() || (it.text || "").trim() || it.tags?.length)) items.push(it);
        else if (keep.characters && it.label === "character" && named.length) {
            const { sent, ...rest } = it; // kept on purpose, so the next Boxes from picture leaves it too
            items.push({ ...rest, caption: [...named.map((a) => `(${a})`), ...(keep.lora ? mlLoraTags(it.caption) : [])].join(" ") });
        }
    }
    return { caption: mlPrependTriggerLine(body, triggers), extra: keep.lora ? old.extra : "", items };
}

// the characters Boxes from picture leaves in place: those with a line or box from before this picture, unless
// it found them again. The last run's own finds (boxes marked `sent`) make way for the new ones.
function mlKeptAbbrs(items, caption, characters, made) {
    const inBoxes = (list, a) => list.some((it) => mlCaptionHas(it.caption || "", a));
    const own = items.filter((it) => !it.sent);
    const sent = items.filter((it) => it.sent);
    return mlLoadedAbbrs(caption, characters).filter((a) => !inBoxes(made, a) && (inBoxes(own, a) || !inBoxes(sent, a)));
}

// true for a box that holds a loaded character, or one drawn by hand as a character
function mlIsCharacterBox(item, abbrs) {
    if (abbrs.some((a) => mlCaptionHas(item.caption || "", a))) return true;
    return item.label === "character" && !item.sent;
}

// boxes made from a picture: each box that names a picked character gets that character's tags
function mlTagNamed(items, picked, max) {
    return items.map((it) => {
        if (it.label !== "character") return it;
        const mine = picked.filter((c) => c.tags?.length && mlCaptionHas(it.caption || "", c.abbr));
        return mine.length ? { ...it, tags: mine.reduce((tags, c) => mlMergeList(tags, c.tags, max), it.tags || []) } : it;
    });
}

// a box's tags without those of characters its caption no longer names; what a character
// still in the caption also has, and anything no character has, stays. Case is ignored.
function mlDropAbsentTags(caption, tags, characters) {
    const keep = new Set();
    const drop = new Set();
    for (const c of characters || []) {
        if (!c?.abbr) continue;
        const into = mlCaptionHas(caption, c.abbr) ? keep : drop;
        for (const t of c.tags || []) into.add(String(t).toLowerCase());
    }
    return tags.filter((v) => !drop.has(v.toLowerCase()) || keep.has(v.toLowerCase()));
}

// ----- a character box's caption as three fields: doing, expression, looking at -----
// The prompt has one caption per box, so the fields are views of it: "(WS) waves. Expression: happy,
// brows raised. Looking at (JB). Left side of the image." LoRA Forge writes captions the same way.
const ML_EXPRESSION = /(^|\s)Expression:\s*(.*?)(?:[.!?]+(?=\s|$)|(?=\n)|$)/;
const ML_LOOKING = /(^|[.!?)>"'\u201D\u2019\]]\s+|\n)Looking\s+(?![^.!?\n]*,\s*(?:he|she|they|it)\b)(.*?)(?:[.!?]+(?=\s|$)|(?=\n)|$)/;
const ML_LOOK_WAY = /^(?:at|to|toward|towards|up|upward|upwards|down|downward|downwards|away|off|out|into|over|straight|ahead|forward|directly|sideways|left|right|back)\b/i;
// where the box sits, which LoRA Forge puts last
const ML_PLACE_END = /(^|[.!?)]\s+)((?:Fills the whole image|[A-Z][^.!?]*\bof the image\b[^.!?]*)\.\s*)$/;

function mlSplitCaption(caption) {
    let doing = String(caption || "");
    const out = { expression: "", looking: "" };
    for (const [key, find] of [["expression", ML_EXPRESSION], ["looking", ML_LOOKING]]) {
        const m = doing.match(find);
        if (!m || !m[2].trim()) continue;
        out[key] = m[2].trim();
        const before = doing.slice(0, m.index) + m[1];
        const after = doing.slice(m.index + m[0].length);
        doing = after.trim() ? before + after.replace(/^[^\S\n]+/, "") : before.trimEnd();
    }
    out.looking = out.looking.replace(/^at\s+/i, "");
    return { doing, ...out };
}

function mlJoinCaption({ doing, expression, looking }) {
    // one sentence each, or the caption could not be split again
    const one = (s) => String(s || "").trim().replace(/[.!?]+$/, "").replace(/[.!?]+\s+/g, ", ").replace(/\s+/g, " ").trim();
    const face = one(expression).replace(/^Expression:\s*/i, "");
    const at = one(looking).replace(/^looking\s+/i, "");
    const added = [face && `Expression: ${face}.`, at && `Looking ${ML_LOOK_WAY.test(at) ? at : `at ${at}`}.`].filter(Boolean).join(" ");
    if (!added) return String(doing || "");
    const text = String(doing || "").trim();
    const place = text.match(ML_PLACE_END);
    let head = place ? (text.slice(0, place.index) + place[1]).trim() : text;
    // "(WS)" or a LoRA tag alone is no sentence, so it takes no full stop
    if (head.replace(/\([A-Za-z0-9]{1,5}\)|<lora:[^>]*>/g, "").trim() && !/[.!?]["'\u201D\u2019)]*$/.test(head)) head += ".";
    return [head, added, place ? place[2].trim() : ""].filter(Boolean).join(" ");
}

// who a character can look at: how the other shown character boxes start, "(WS)" or "Woman1", and the viewer
function mlLookTargets(items, item) {
    const names = items.filter((it) => it !== item && it.label === "character" && !it.hidden)
        .map((it) => (it.caption || "").trim().match(/^(?:\([A-Za-z0-9]{1,5}\)|[A-Z][a-z]+\d+)/)?.[0]).filter(Boolean);
    return [...new Set(names), "the viewer"];
}
