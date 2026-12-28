// tests for javascript/fields.js (tags). Run: node tests/test_fields_js.js
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "javascript", "fields.js"), "utf8"), ctx);
const { mlParseTags, mlCleanTags, mlMergeList, mlSplitLoraPick, mlPrependTriggerLine, mlLoraNames, mlLoadedTriggers } = ctx;
const eq = (a, b, msg) => assert.deepStrictEqual(Array.from(a), b, msg);

eq(mlParseTags(" old man, , Old Man,hat\nscarf "), ["old man", "hat", "scarf"], "split, trim, drop empties, dedupe ignoring case");
eq(mlParseTags(""), [], "empty text");

eq(mlCleanTags(["a", " a ", 3, "", "B"]), ["a", "B"], "non-strings and blanks dropped");
assert.strictEqual(mlCleanTags(Array.from({ length: 20 }, (_, i) => "t" + i)).length, 16, "at most 16 tags");
eq(mlCleanTags(null), [], "not a list");

eq(mlMergeList(["a", "B"], ["b", "c"], 16), ["a", "B", "c"], "keeps order, skips case-insensitive duplicates");
eq(mlMergeList(["a", "b"], ["c"], 2), ["a", "b"], "respects the cap");

// ----- LoRA pick: tag vs trigger words -----
{
    const p = mlSplitLoraPick("<lora:ink style:0.8> ink sketch, crosshatch");
    assert.strictEqual(p.tag, "<lora:ink style:0.8>");
    assert.strictEqual(p.trigger, "ink sketch, crosshatch");
    const bare = mlSplitLoraPick("<lora:plain:1>");
    assert.strictEqual(bare.tag, "<lora:plain:1>");
    assert.strictEqual(bare.trigger, "", "no trigger words");
    const lead = mlSplitLoraPick(" <lora:x:1>  ,  word ");
    assert.strictEqual(lead.trigger, "word", "stray comma and spaces trimmed");
}
{
    assert.strictEqual(mlPrependTriggerLine("A man walks.", "ink sketch, crosshatch"), "ink sketch, crosshatch\nA man walks.", "own first line");
    assert.strictEqual(mlPrependTriggerLine("", "ink sketch"), "ink sketch", "empty caption");
    assert.strictEqual(mlPrependTriggerLine("A man walks.", ""), "A man walks.", "no trigger words");
    assert.strictEqual(mlPrependTriggerLine("Ink Sketch\nA man walks.", "ink sketch, crosshatch"), "crosshatch\nInk Sketch\nA man walks.", "words already there are not repeated");
    assert.strictEqual(mlPrependTriggerLine("x", "a, A, b"), "a, b\nx", "repeats inside the pick dropped");
}

// ----- Keep LoRA: the loaded LoRA's trigger words move to the new caption -----
{
    const known = { "ink style": "ink sketch, crosshatch", other: "neon" };
    eq(mlLoraNames("<lora:ink style:0.8> x <lora:plain:1>"), ["ink style", "plain"]);
    assert.strictEqual(mlLoadedTriggers("<lora:ink style:0.8>", "Ink Sketch, crosshatch\na park", known), "ink sketch, crosshatch");
    assert.strictEqual(mlLoadedTriggers("<lora:ink style:0.8>", "crosshatch\na park", known), "crosshatch", "a deleted word stays deleted");
    assert.strictEqual(mlLoadedTriggers("<lora:plain:1>", "neon", known), "", "no LoRA, no words");
    assert.strictEqual(mlLoadedTriggers("", "neon", known), "");
}

assert.strictEqual(mlLoadedTriggers("<lora:a:1>", "Old Ink Style Showing a park", { a: "ink style showing, park bench, ," }), "ink style showing", "a trigger that runs into the sentence counts, whole words only");
console.log("fields.js: all assertions passed");
