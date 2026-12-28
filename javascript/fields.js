// MOSS-Image "tags" lists for the MOSS Layout (used by main.js and decompile.js)

const ML_MAX_TAGS = 16;

// a list with blanks and case-insensitive repeats removed, cut at max
function mlMergeList(a, b, max) {
    const out = [];
    const seen = new Set();
    for (const v of [...a, ...b]) {
        const key = v.toLowerCase();
        if (seen.has(key) || out.length >= max) continue;
        seen.add(key);
        out.push(v);
    }
    return out;
}

function mlCleanTags(list) {
    if (!Array.isArray(list)) return [];
    const tags = list.filter((t) => typeof t === "string").map((t) => t.trim()).filter(Boolean);
    return mlMergeList(tags, [], ML_MAX_TAGS);
}

// typed text: tags are separated by commas or new lines
function mlParseTags(text) {
    return mlCleanTags(String(text || "").split(/[,\n]/));
}

// a pick from the LoRA tab is "<lora:name:weight>" plus the LoRA's trigger words, if it has any
function mlSplitLoraPick(text) {
    const s = String(text || "").trim();
    const m = s.match(/^(<lora:[^>]*>)(.*)$/s);
    if (!m) return { tag: s, trigger: "" };
    return { tag: m[1], trigger: m[2].trim().replace(/^[,\s]+|[,\s]+$/g, "") };
}

// a LoRA's trigger words as a new first line of the main caption, skipping words the caption already holds
function mlPrependTriggerLine(caption, words) {
    const body = String(caption || "").trim();
    const have = new Set(body.split(/[,\n]/).map((w) => w.trim().toLowerCase()).filter(Boolean));
    const add = [];
    for (const w of String(words || "").split(",").map((x) => x.trim())) {
        if (!w || have.has(w.toLowerCase())) continue;
        have.add(w.toLowerCase());
        add.push(w);
    }
    if (!add.length) return body;
    return body ? `${add.join(", ")}\n${body}` : add.join(", ");
}

// the whole LoRA tags in a text
function mlLoraTags(text) {
    return String(text || "").match(/<lora:[^>]+>/g) || [];
}

// the names of the LoRAs in an Extra text
function mlLoraNames(extra) {
    return [...String(extra || "").matchAll(/<lora:([^:>]+)/g)].map((m) => m[1].trim());
}

// the trigger words of the LoRAs in Extra that the main caption still holds (a word the user
// deleted stays deleted), also when they run straight into a sentence. `known` maps a LoRA name to the trigger words it was picked with.
function mlLoadedTriggers(extra, caption, known) {
    const text = ` ${String(caption || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
    const have = (w) => text.includes(` ${w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `);
    const words = mlLoraNames(extra).flatMap((n) => (Object.hasOwn(known, n) ? String(known[n]).split(",") : []));
    return mlMergeList(words.map((w) => w.trim()).filter((w) => /[\p{L}\p{N}]/u.test(w) && have(w)), [], Infinity).join(", ");
}
