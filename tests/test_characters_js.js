// tests for javascript/characters.js. Run: node tests/test_characters_js.js
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "javascript", "characters.js"), "utf8"), ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "javascript", "fields.js"), "utf8"), ctx);
const { mlCaptionLine, mlCaptionHas, mlAppendCharacter, mlAddAbbr, mlDropAbsentTags, mlCharacterLines, mlKeepCharacterLines, mlIsCharacterBox } = ctx;

const c = { abbr: "MR", name: "Mira Reed", description: "green scarf" };

assert.strictEqual(mlCaptionLine(c), "(MR) Mira Reed, green scarf");
assert.strictEqual(mlAppendCharacter("", c), "(MR) Mira Reed, green scarf");
assert.strictEqual(mlAppendCharacter("   ", c), "(MR) Mira Reed, green scarf");
assert.strictEqual(mlAppendCharacter("a park", c), "a park\n(MR) Mira Reed, green scarf");
assert.strictEqual(mlAppendCharacter("a park\n", c), "a park\n(MR) Mira Reed, green scarf");
assert.strictEqual(mlAppendCharacter("a park\n\n  ", c), "a park\n(MR) Mira Reed, green scarf");
assert.strictEqual(mlAppendCharacter("(mr) x", c), null);
assert.strictEqual(mlCaptionHas("(MR) x", "MR"), true);
assert.strictEqual(mlCaptionHas("(MR) x", "M"), false);
assert.strictEqual(mlCaptionHas("MR waves", "MR"), false);
assert.strictEqual(mlAppendCharacter("(MR) Mira", { abbr: "L", name: "Lou", description: "d" }), "(MR) Mira\n(L) Lou, d");

// a box caption names the character by its abbreviation, at the start
assert.strictEqual(mlAddAbbr("", "MR"), "(MR)");
assert.strictEqual(mlAddAbbr("waving", "MR"), "(MR) waving");
assert.strictEqual(mlAddAbbr("  waving", "MR"), "(MR) waving");
assert.strictEqual(mlAddAbbr("(OB) and (mr) waving", "MR"), null, "already there");
assert.strictEqual(mlAddAbbr("(OB) waving", "MR"), "(MR) (OB) waving");

// a character gone from the box caption takes its tags with it
const cast = [
    { abbr: "MR", tags: ["green scarf", "Short Hair"] },
    { abbr: "OB", tags: ["red coat", "short hair"] },
];
const plain = (o) => JSON.parse(JSON.stringify(o));
const all = ["green scarf", "Short Hair", "red coat", "smiling"];
assert.deepStrictEqual(plain(mlDropAbsentTags("(OB) waving", all, cast)), ["Short Hair", "red coat", "smiling"], "shared stays, own typed stays");
assert.deepStrictEqual(plain(mlDropAbsentTags("waving", all, cast)), ["smiling"], "nobody left");
assert.deepStrictEqual(plain(mlDropAbsentTags("(mr) and (OB)", all, cast)), all, "both there");
assert.deepStrictEqual(plain(mlDropAbsentTags("x", ["a"], [])), ["a"], "no cast loaded");

// Keep characters: loaded characters' lines and boxes outlive a send
const oldCap = "a park\n(MR) Mira Reed, green scarf\nWoman1: red hair\n(OB) Otto, red coat";
assert.deepStrictEqual(plain(mlCharacterLines(oldCap)), ["(MR) Mira Reed, green scarf", "(OB) Otto, red coat"]);
assert.strictEqual(mlKeepCharacterLines("a beach", oldCap), "a beach\n(MR) Mira Reed, green scarf\n(OB) Otto, red coat");
assert.strictEqual(mlKeepCharacterLines("a beach\n(mr) Mira", oldCap), "a beach\n(mr) Mira\n(OB) Otto, red coat", "not added twice");
assert.strictEqual(mlKeepCharacterLines("a beach", "a park"), "a beach");
assert.strictEqual(mlIsCharacterBox({ label: "character", caption: "(MR) waving", sent: true }, ["MR"]), true, "a loaded character in a sent box");
assert.strictEqual(mlIsCharacterBox({ label: "character", caption: "a woman", sent: true }, ["MR"]), false, "the last picture's own people go");
assert.strictEqual(mlIsCharacterBox({ label: "character", caption: "a woman" }, []), true, "drawn by hand");
assert.strictEqual(mlIsCharacterBox({ label: "object", caption: "a tree" }, ["MR"]), false);


// people named in a picture get their saved tags, on their own boxes only
{
    const mira = { abbr: "MR", tags: ["freckles", "Jacket"] };
    const items = [
        { label: "character", caption: "(MR) rides a bicycle", tags: ["jacket"] },
        { label: "character", caption: "an unknown man", tags: [] },
        { label: "object", caption: "Panel 1: (MR) waves", tags: [] },
    ];
    const out = ctx.mlTagNamed(items, [mira, { abbr: "OB" }], 10);
    assert.deepStrictEqual(Array.from(out, (it) => Array.from(it.tags)), [["jacket", "freckles"], [], []]);
}

// a new picture: the scene goes, the LoRA and the characters stay as ticked
{
    const mira = { abbr: "MR", name: "Mira Reed", description: "a courier", tags: ["freckles"] };
    const known = { ink: "Ink Sketch Showing, crosshatch" };
    const box = (label, caption, more = {}) => ({ label, caption, text: "", tags: [], bbox: [0, 0, 9, 9], ...more });
    const layout = {
        summary: {
            caption: "Ink sketch showing two people in a harbour <lora:glow:0.5>.\n(MR) Mira Reed, a courier They wear an orange coat.\nunknown man has short hair.",
            extra: "<lora:ink:1> crisp",
        },
        items: [
            box("character", "(MR) waves <lora:mira:1>. Left side.", { sent: true, tags: ["freckles"] }),
            box("character", "unknown man stands", { sent: true }),
            box("object", "a boat"),
            box("character", ""),
        ],
    };
    const run = (lora, characters, mine) => JSON.parse(JSON.stringify(ctx.mlKeepForNewPicture(layout, { lora, characters, mine }, [mira], known)));
    const both = run(true, true, false);
    assert.strictEqual(both.caption, "Ink Sketch Showing\n(MR) Mira Reed, a courier\n<lora:glow:0.5>");
    assert.strictEqual(both.extra, "<lora:ink:1> crisp");
    assert.deepStrictEqual(both.items, [{ label: "character", caption: "(MR) <lora:mira:1>", text: "", tags: ["freckles"], bbox: [0, 0, 9, 9] }]);
    assert.deepStrictEqual(run(false, false, false), { caption: "", extra: "", items: [] });
    assert.deepStrictEqual(run(false, true, false).items.map((i) => i.caption), ["(MR)"]);
    assert.deepStrictEqual(run(false, false, true).items.map((i) => i.caption), ["a boat"], "boxes drawn here stay whole, empty ones go");
    assert.strictEqual(layout.items[0].sent, true, "the old layout is untouched, for undo");

    const kept = (items, made, caption = "(MR) Mira Reed, a courier") => Array.from(ctx.mlKeptAbbrs(items, caption, [], made));
    assert.deepStrictEqual(kept([box("character", "(MR)")], [box("character", "Man1 stands")]), ["MR"]);
    assert.deepStrictEqual(kept([box("character", "(MR)")], [box("character", "(MR) waves")]), [], "found again");
    assert.deepStrictEqual(kept([box("character", "(MR) waves", { sent: true })], []), [], "the last run's own find");
    assert.deepStrictEqual(kept([], []), ["MR"], "only a line in the caption");
}

// ----- a character's caption as fields -----
{
    const { mlSplitCaption, mlJoinCaption, mlLookTargets } = ctx;
    const split = (t) => ({ ...mlSplitCaption(t) });
    const sent = "(MR) leans on (LO). Expression: joyful, brows raised, eyes closed. Looking at (LO). Left side of the image, from top to bottom.";
    assert.deepStrictEqual(split(sent), { doing: "(MR) leans on (LO). Left side of the image, from top to bottom.", expression: "joyful, brows raised, eyes closed", looking: "(LO)" });
    for (const t of [sent, "", "(MR)", "(MR) waves", "(MR) <lora:mira:0.8> waves.\nA second line.", "Expression: calm.",
        "(MR) Expression: calm. Looking down at the cup.", "Man1 sits. Looking off to the left. Fills the whole image.", "(MR) Looking at the viewer."])
        assert.strictEqual(mlJoinCaption(mlSplitCaption(t)), t, `round trip: ${t}`);

    const join = (doing, expression, looking) => mlJoinCaption({ doing, expression, looking });
    assert.strictEqual(join("(MR) waves", "happy", "(LO)"), "(MR) waves. Expression: happy. Looking at (LO).");
    assert.strictEqual(join("(MR)", "", "the viewer"), "(MR) Looking at the viewer.");
    assert.strictEqual(join("(MR) waves ", "", ""), "(MR) waves ", "left as typed");
    assert.strictEqual(join("(MR) waves", "Shocked. Mouth open.", "looking up at the sky."), "(MR) waves. Expression: Shocked, Mouth open. Looking up at the sky.");
    assert.strictEqual(split(join("(MR) waves", "Shocked. Mouth open.", "")).expression, "Shocked, Mouth open");
    assert.strictEqual(split("Looking at (LO), she waves.").looking, "", "an ordinary sentence stays whole");
    assert.strictEqual(split("(MR) is looking at (LO).").doing, "(MR) is looking at (LO).");
    assert.strictEqual(split("(MR) waves. Looking at (LO). Then, she sits.").looking, "(LO)");

    const boxes = ["(MR) waves", "Woman1 sits", "(LO) stands", "a dog"].map((caption) => ({ label: "character", caption }));
    boxes.push({ label: "character", caption: "(HD)", hidden: true }, { label: "object", caption: "(OB) sign" });
    assert.deepStrictEqual(Array.from(mlLookTargets(boxes, boxes[0])), ["Woman1", "(LO)", "the viewer"]);
}
console.log("characters.js: all assertions passed");
