// a prompt sent from the builder loads back as it was typed. Run: node tests/test_decompile_js.js
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ctx = vm.createContext({});
for (const f of ["fields.js", "compile.js", "decompile.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "javascript", f), "utf8"), ctx);
const { mlCompilePrompt, mlDecompilePrompt } = ctx;

const layout = {
    width: 1024, height: 768, bbox_coord_space: "abs", bbox_format: "xyxy",
    summary: { canvas: "single", caption: "a park\n(OB) Bram, (red:-1) shirt" },
    items: [{ label: "character", caption: "(OB) waving", bbox: [10, 20, 300, 400] }],
};
// as Send does: the compiled prompt, then Extra, on one line
const sent = (mlCompilePrompt(JSON.stringify(layout)) + "\n<lora:x:1>").replaceAll("\n", " ");
assert.ok(sent.includes(String.raw`\(OB\)`),"brackets are escaped in the prompt itself");
const back = mlDecompilePrompt(sent, 1024, 768);
assert.strictEqual(back.summary.caption, "a park\n(OB) Bram, (red:-1) shirt", "brackets come back as typed");
assert.strictEqual(back.items[0].caption, "(OB) waving");
assert.deepStrictEqual(Array.from(back.items[0].bbox), [10, 20, 300, 400]);
assert.strictEqual(back.extra, "<lora:x:1>");
// sending it again gives the same prompt
const again = { ...layout, summary: { canvas: back.summary.canvas, caption: back.summary.caption }, items: back.items.map(({ tags, ...i }) => ({ ...i, bbox: Array.from(i.bbox) })) }; // empty lists are left out, as main.js buildJson does
assert.strictEqual((mlCompilePrompt(JSON.stringify(again)) + "\n<lora:x:1>").replaceAll("\n", " "), sent, "a second send is identical");

// tags go out in the prompt and come back on load; a palette in an old prompt is dropped
{
    const rich = {
        width: 512, height: 512, bbox_coord_space: "abs", bbox_format: "xyxy",
        summary: { canvas: "single", caption: "a harbour" },
        items: [
            { label: "object", caption: "a boat", tags: ["boat", "wooden"], bbox: [0, 0, 128, 128] },
            { label: "text", caption: "sign", text: "OPEN", tags: ["sign"], bbox: [200, 200, 300, 260] },
        ],
    };
    const back = mlDecompilePrompt(mlCompilePrompt(JSON.stringify(rich)), 512, 512);
    assert.deepStrictEqual(Array.from(back.items[0].tags), ["boat", "wooden"]);
    assert.deepStrictEqual(Array.from(back.items[1].tags), ["sign"]);
    const withPalette = JSON.stringify({ summary: { caption: "a", palette: ["#112233"] }, items: [{ label: "object", caption: "b", palette: ["#445566"], bbox: [-64, -64, 64, 64] }], bbox_coord_space: "abs_centralized", bbox_format: "yxyx" });
    const dropped = mlDecompilePrompt(withPalette, 512, 512);
    assert.strictEqual("palette" in dropped.summary, false, "summary palette dropped");
    assert.strictEqual("palette" in dropped.items[0], false, "box palette dropped");
    const old = mlDecompilePrompt(sent, 1024, 768);
    assert.deepStrictEqual(Array.from(old.items[0].tags), [], "an old prompt has no tags");
}

// a hidden box in a saved layout stays hidden when loaded
{
    const box = { label: "object", caption: "a cup", bbox: [0, 0, 64, 64] };
    const d = vm.runInContext("mlDecompilePrompt", ctx)({ width: 512, height: 512, summary: { caption: "a table" }, items: [{ ...box, hidden: true }, box] });
    assert.strictEqual(d.items[0].hidden, true);
    assert.strictEqual("hidden" in d.items[1], false);
}

console.log("decompile.js: all assertions passed");
