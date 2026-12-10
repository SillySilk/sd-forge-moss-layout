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

// a box's tags and palette without those of characters its caption no longer names; what a character
// still in the caption also has, and anything no character has, stays. Case is ignored.
function mlDropAbsentLists(caption, tags, palette, characters) {
    const keep = { tags: new Set(), palette: new Set() };
    const drop = { tags: new Set(), palette: new Set() };
    for (const c of characters || []) {
        if (!c?.abbr) continue;
        const into = mlCaptionHas(caption, c.abbr) ? keep : drop;
        for (const t of c.tags || []) into.tags.add(String(t).toLowerCase());
        for (const p of c.palette || []) into.palette.add(String(p).toLowerCase());
    }
    const filter = (list, key) => list.filter((v) => !drop[key].has(v.toLowerCase()) || keep[key].has(v.toLowerCase()));
    return { tags: filter(tags, "tags"), palette: filter(palette, "palette") };
}
