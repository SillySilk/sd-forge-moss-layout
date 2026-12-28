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

console.log("characters.js: all assertions passed");
