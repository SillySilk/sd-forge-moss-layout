// tests for javascript/editing.js. Run: node tests/test_editing_js.js
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ctx = vm.createContext({});
// a top-level class is a global binding in the browser but not a context property here, so expose it
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "javascript", "fields.js"), "utf8"), ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "javascript", "editing.js"), "utf8") + "\nglobalThis.MlHistory = MlHistory;", ctx);
const { MlHistory, mlResizeBox, mlMoveBox, mlFixBox, mlSnap16, mlSnapOffset, mlSnapTargets, mlSavedLayout, mlBlankLayout, mlMergeSent, mlMergeRecheck, mlScaleBox, mlPlacementClash } = ctx;
const eq = (a, b, msg) => assert.deepStrictEqual(Array.from(a), b, msg);

// ----- history -----
{
    const hst = new MlHistory(50);
    hst.reset("A");
    assert.strictEqual(hst.canUndo(), false);
    hst.commit("B", null, 0);
    hst.commit("C", null, 10);
    assert.strictEqual(hst.undo(), "B");
    assert.strictEqual(hst.undo(), "A");
    assert.strictEqual(hst.undo(), null, "nothing before the first state");
    assert.strictEqual(hst.redo(), "B");
    assert.strictEqual(hst.redo(), "C");
    assert.strictEqual(hst.redo(), null);
}
{
    // an unchanged state is not a new step
    const hst = new MlHistory(50);
    hst.reset("A");
    hst.commit("A", null, 0);
    assert.strictEqual(hst.canUndo(), false);
}
{
    // typing in one field is one step; a different field or a pause starts a new one
    const hst = new MlHistory(50);
    hst.reset("A");
    hst.commit("A1", "caption:1", 0);
    hst.commit("A12", "caption:1", 300);
    hst.commit("A123", "caption:1", 600);
    assert.strictEqual(hst.undo(), "A");
    hst.redo();
    hst.commit("X", "caption:2", 700);
    hst.commit("Y", "caption:2", 5000);
    assert.strictEqual(hst.undo(), "X");
    assert.strictEqual(hst.undo(), "A123");
}
{
    // a new change after an undo drops the redo branch
    const hst = new MlHistory(50);
    hst.reset("A");
    hst.commit("B", null, 0);
    hst.undo();
    hst.commit("C", null, 10);
    assert.strictEqual(hst.canRedo(), false);
    assert.strictEqual(hst.undo(), "A");
}
{
    // the oldest steps fall off past the limit
    const hst = new MlHistory(3);
    hst.reset("0");
    for (const s of ["1", "2", "3", "4"]) hst.commit(s, null, 0);
    assert.strictEqual(hst.undo(), "3");
    assert.strictEqual(hst.undo(), "2");
    assert.strictEqual(hst.undo(), "1");
    assert.strictEqual(hst.undo(), null);
}

// ----- resize -----
const W = 1000, H = 800, MIN = 16;
const box = [100, 100, 300, 200]; // 200 x 100
eq(mlResizeBox(box, "se", 50, 20, { maxW: W, maxH: H, min: MIN }), [100, 100, 350, 220], "corner moves both edges");
eq(mlResizeBox(box, "e", 50, 99, { maxW: W, maxH: H, min: MIN }), [100, 100, 350, 200], "side handle ignores the other axis");
eq(mlResizeBox(box, "n", 7, -40, { maxW: W, maxH: H, min: MIN }), [100, 60, 300, 200], "top edge");
eq(mlResizeBox(box, "nw", -20, -10, { maxW: W, maxH: H, min: MIN }), [80, 90, 300, 200], "top-left corner, opposite corner fixed");
eq(mlResizeBox(box, "w", 500, 0, { maxW: W, maxH: H, min: MIN }), [284, 100, 300, 200], "never smaller than min");
eq(mlResizeBox(box, "e", 5000, 0, { maxW: W, maxH: H, min: MIN }), [100, 100, 1000, 200], "never past the canvas");
eq(mlResizeBox(box, "nw", -500, -500, { maxW: W, maxH: H, min: MIN }), [0, 0, 300, 200], "never before 0");

// Shift keeps the shape (2:1 here), anchored at the opposite corner / edge
eq(mlResizeBox(box, "se", 100, 0, { maxW: W, maxH: H, min: MIN, keepAspect: true }), [100, 100, 400, 250], "corner keeps 2:1");
eq(mlResizeBox(box, "nw", -100, 0, { maxW: W, maxH: H, min: MIN, keepAspect: true }), [0, 50, 300, 200], "nw keeps 2:1");
eq(mlResizeBox(box, "s", 0, 50, { maxW: W, maxH: H, min: MIN, keepAspect: true }), [50, 100, 350, 250], "bottom side keeps 2:1, centred across");
eq(mlResizeBox(box, "se", 5000, 5000, { maxW: W, maxH: H, min: MIN, keepAspect: true }), [100, 100, 1000, 550], "kept shape still stops at the canvas");
{
    const r = mlResizeBox(box, "se", -1000, -1000, { maxW: W, maxH: H, min: MIN, keepAspect: true });
    assert.ok(r[2] - r[0] >= MIN && r[3] - r[1] >= MIN, "kept shape still respects min");
    assert.strictEqual((r[2] - r[0]) / (r[3] - r[1]), 2, "and keeps 2:1 at the minimum");
}

// ----- move (arrow keys) -----
eq(mlMoveBox(box, 8, 0, W, H), [108, 100, 308, 200]);
eq(mlMoveBox(box, -500, 0, W, H), [0, 100, 200, 200], "stops at the left edge, size kept");
eq(mlMoveBox(box, 0, 5000, W, H), [100, 700, 300, 800], "stops at the bottom edge, size kept");

// ----- typed box numbers (list inputs) -----
eq(mlFixBox([300, 200, 100, 50], W, H, MIN), [100, 50, 300, 200], "swapped corners are put in order");
eq(mlFixBox([-20, 100, 2000, 900], W, H, MIN), [0, 100, 1000, 800], "kept inside the canvas");
eq(mlFixBox([500, 100, 505, 300], W, H, MIN), [500, 100, 516, 300], "too thin grows to the minimum");
eq(mlFixBox([995, 100, 999, 300], W, H, MIN), [984, 100, 1000, 300], "at the edge it grows inward");
eq(mlFixBox([100.4, 50.6, 300, 200], W, H, MIN), [100, 51, 300, 200], "whole pixels");

// ----- resolution must be a multiple of 16 for the prompt -----
assert.strictEqual(mlSnap16(1000), 1008);
assert.strictEqual(mlSnap16(1080), 1088);
assert.strictEqual(mlSnap16(1024), 1024);
assert.strictEqual(mlSnap16(3), 16, "never below 16");
assert.strictEqual(mlSnap16(NaN), null, "not a number");

// ----- snapping while dragging -----
{
    // the nearest of the box's points (edges / centre) to any target, within the threshold
    const r = mlSnapOffset([100, 150, 200], [0, 196, 500], 8);
    assert.deepStrictEqual({ ...r }, { delta: -4, at: 196 }, "right edge 200 snaps to 196");
    assert.strictEqual(mlSnapOffset([100, 150, 200], [0, 300, 500], 8), null, "nothing close enough");
    const c = mlSnapOffset([100, 150, 200], [153, 205], 8);
    assert.deepStrictEqual({ ...c }, { delta: 3, at: 153 }, "the closest one wins");
}
{
    // targets: canvas edges and centre, plus every other box's edges and centre
    const t = mlSnapTargets([[10, 20, 110, 220]], 1000, 800);
    eq(t.x, [0, 500, 1000, 10, 60, 110]);
    eq(t.y, [0, 400, 800, 20, 120, 220]);
}

// ----- autosaved layout (read back after a page refresh) -----
{
    const good = { width: 1024, height: 768, summary: { caption: "a", meta: "m", extra: "x", canvas: "single" },
        items: [{ label: "text", caption: "c", text: "t", bbox: [1, 2, 30, 40] }] };
    const r = mlSavedLayout(JSON.stringify(good));
    assert.strictEqual(r.width, 1024);
    assert.strictEqual(r.items[0].text, "t");
    eq(r.items[0].bbox, [1, 2, 30, 40]);
    assert.strictEqual(mlSavedLayout(null), null, "nothing saved");
    assert.strictEqual(mlSavedLayout("{not json"), null, "damaged");
    assert.strictEqual(mlSavedLayout(JSON.stringify({ ...good, width: 1000 })), null, "size not a multiple of 16");
    assert.strictEqual(mlSavedLayout(JSON.stringify({ ...good, items: [] })), null, "no boxes");
    assert.strictEqual(mlSavedLayout(JSON.stringify({ ...good, items: [{ label: "x", caption: "", bbox: [0, 0, 1, 1] }] })), null, "bad label");
    assert.strictEqual(mlSavedLayout(JSON.stringify({ ...good, summary: { caption: "a" } })).summary.canvas, "single", "missing fields get defaults");
    const off = mlSavedLayout(JSON.stringify({ ...good, items: [{ label: "object", caption: "", bbox: [900, 0, 2000, 900] }] }));
    eq(off.items[0].bbox, [900, 0, 1024, 768], "a box past the edge is pulled inside");
}

// ----- a blank canvas is not saved over the last session -----
{
    const blank = { summary: { caption: "", meta: " ", extra: "" }, items: [{ caption: "", text: "" }] };
    assert.strictEqual(mlBlankLayout(blank), true, "fresh canvas");
    assert.strictEqual(mlBlankLayout({ ...blank, items: [{ caption: "", text: "", tags: [] }] }), true, "empty lists are still blank");
    assert.strictEqual(mlBlankLayout({ ...blank, items: [{ caption: "", text: "", tags: ["hat"] }] }), false, "a box tag");
    assert.strictEqual(mlBlankLayout({ ...blank, items: [{ caption: "", text: "" }, { caption: " ", text: "" }] }), true, "empty boxes only");
    assert.strictEqual(mlBlankLayout({ ...blank, summary: { ...blank.summary, caption: "a park" } }), false, "summary caption");
    assert.strictEqual(mlBlankLayout({ ...blank, summary: { ...blank.summary, extra: "<lora:x:1>" } }), false, "extra");
    assert.strictEqual(mlBlankLayout({ ...blank, items: [{ caption: "a dog", text: "" }] }), false, "a box caption");
    assert.strictEqual(mlBlankLayout({ ...blank, items: [{ caption: "", text: "SALE" }] }), false, "a box text");
}

// ----- tags survive a page refresh; an old palette is dropped -----
{
    const saved = { width: 512, height: 512, summary: { caption: "a", meta: "", extra: "", canvas: "single", palette: ["#112233", "blue"] },
        items: [{ label: "object", caption: "c", text: "", tags: ["hat", " hat "], palette: ["#abcdef"], bbox: [0, 0, 64, 64] }] };
    const r = mlSavedLayout(JSON.stringify(saved));
    assert.strictEqual("palette" in r.summary, false, "summary palette dropped");
    eq(r.items[0].tags, ["hat"], "tags cleaned");
    assert.strictEqual("palette" in r.items[0], false, "box palette dropped");
    const old = mlSavedLayout(JSON.stringify({ width: 512, height: 512, summary: { caption: "a" }, items: [{ label: "object", caption: "c", bbox: [0, 0, 64, 64] }] }));
    eq(old.items[0].tags, [], "an old session has no tags");
    assert.strictEqual("sent" in old.items[0], false);
    const fromSend = mlSavedLayout(JSON.stringify({ width: 512, height: 512, summary: {}, items: [{ label: "object", caption: "c", bbox: [0, 0, 64, 64], sent: true }] }));
    assert.strictEqual(fromSend.items[0].sent, true, "a restored box still knows it was sent");
}

// ----- Keep my boxes: a send replaces the last send's boxes, never the hand-made ones -----
{
    const mine = { label: "text", caption: "title", text: "SALE", tags: [], bbox: [0, 0, 256, 64] };
    const blank = { label: "character", caption: "", text: "", tags: [], bbox: [0, 0, 64, 64] };
    const oldSent = { label: "object", caption: "old tree", text: "", tags: [], bbox: [300, 300, 400, 400], sent: true };
    const incoming = [{ label: "character", caption: "a knight", text: "", tags: ["armor"], bbox: [100, 100, 300, 500] }];
    const r = mlMergeSent([mine, oldSent, blank], 512, 512, incoming, 512, 512);
    assert.strictEqual(r.length, 2, "last send and empty hand-made boxes are dropped");
    assert.strictEqual(r[0].caption, "title", "hand-made boxes come first");
    assert.strictEqual(r[0].sent, undefined, "a hand-made box stays unmarked");
    eq(r[0].bbox, [0, 0, 256, 64], "same size: the hand-made box stays put");
    assert.strictEqual(r[1].caption, "a knight");
    assert.strictEqual(r[1].sent, true, "new boxes are marked as sent");
    eq(r[1].tags, ["armor"]);
    assert.notStrictEqual(r[0], mine, "copies, not the old objects");

    const big = mlMergeSent([mine], 512, 512, [], 1024, 768);
    eq(big[0].bbox, [0, 0, 512, 96], "a new canvas size keeps the box in the same relative spot");
    const tags = mlMergeSent([{ ...blank, tags: ["hat"] }], 512, 512, [], 512, 512);
    assert.strictEqual(tags.length, 1, "a box with only tags still counts as made");
    const some = mlMergeSent([mine, oldSent], 512, 512, [], 512, 512, (it) => it.label === "object");
    assert.strictEqual(some.length, 1, "the caller can choose which boxes stay");
    assert.strictEqual(some[0].sent, true, "a kept sent box is still marked as sent");
    assert.strictEqual(mlMergeSent([mine, oldSent], 512, 512, incoming, 512, 512, () => false).length, 1, "keeping nothing leaves only the new boxes");
}

// ----- resizing the canvas -----
eq(mlScaleBox([100, 200, 300, 400], 1000, 1000, 2000, 500), [200, 100, 600, 200]);
eq(mlScaleBox([0, 0, 1024, 1024], 1024, 1024, 832, 1216), [0, 0, 832, 1216], "a full-canvas box stays full");
eq(mlScaleBox([1000, 0, 1024, 24], 1024, 1024, 512, 512), [496, 0, 512, 16], "never smaller than 16, nor outside");

// ----- words that fight the box -----
{
    const LEFT = [0, 0, 300, 1000];
    const RIGHT = [700, 0, 1000, 1000];
    const TOP = [0, 0, 1000, 300];
    const BOTTOM = [0, 700, 1000, 1000];
    const clash = (text, box) => mlPlacementClash(text, box, 1000, 1000)?.where ?? null;
    assert.strictEqual(clash("a boy holding a stick on the left facing the dog", RIGHT), "on the right");
    assert.strictEqual(clash("a boy on the left", LEFT), null, "words and box agree");
    assert.strictEqual(clash("a boy on the left", [300, 0, 700, 1000]), null, "a middle box is no clash");
    assert.strictEqual(clash("A lamp on the right side of the picture.", LEFT), "on the left");
    assert.strictEqual(clash("large title at the top", BOTTOM), "at the bottom");
    assert.strictEqual(clash("small print in the lower right corner", TOP), "at the top");
    assert.strictEqual(clash("a moon in the upper-left corner, glowing", RIGHT), "on the right");
    for (const text of ["a patch on the left sleeve", "to the left of the dog", "looking to the left", "a ring on the left hand", "a rose at the top of the sign", "", undefined])
        assert.strictEqual(clash(text, RIGHT), null, String(text));
    assert.strictEqual(clash("a rose at the top of the sign", BOTTOM), null);
}

// ----- hidden boxes survive the autosave -----
{
    const box = { label: "object", caption: "a cup", bbox: [0, 0, 64, 64] };
    const saved = mlSavedLayout(JSON.stringify({ width: 512, height: 512, items: [{ ...box, hidden: true }, box] }));
    assert.strictEqual(saved.items[0].hidden, true);
    assert.strictEqual("hidden" in saved.items[1], false);
}

// ----- text read again by LoRA Forge -----
{
    const at = (label, caption, more = {}) => ({ id: caption, label, caption, text: "", tags: [], bbox: [0, 0, 64, 64], ...more });
    const checked = [at("character", "a man"), at("text", "a sign", { text: '"OPEN"' }), at("object", "a car")].map(({ id, ...it }) => it);
    const mine = [at("character", 'a man by "OPNE"', { tags: ["tall"] }), at("object", "a tree", { hidden: true }), at("text", "old"), at("text", "gone"), at("object", "a car", { sent: true })];
    const out = mlMergeRecheck(mine, checked);
    eq(out.map((it) => it.caption), ["a man", "a tree", "a sign", "a car"], "text swapped in place, the rest kept");
    eq([out[0].tags, out[1].hidden, out[2].sent, out[3].sent], [["tall"], true, true, true]);
    eq(mlMergeRecheck([mine[0]], checked.slice(0, 2)).map((it) => it.caption), ["a man", "a sign"], "first text goes last");
}

console.log("editing.js: all assertions passed");
