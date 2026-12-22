/**
 * @module
 * the reference whiteboard's align and distribute keys (#1307): Alt with A, D, W, S, H and V lines
 * the selection up on its left, right, top and bottom edges and its middles across and down, and
 * Alt+Shift+H and Alt+Shift+V space it evenly, by the letter's key on any layout and macOS's
 * Option, which types a symbol there; never with nothing selected, a line alone, an edit open, a
 * gesture under way, AltGr or Ctrl with Alt, and a lone Alt runs nothing. The Align menu's rows and
 * the shortcuts sheet show the same keys the key map runs. The commands are the arranging plugin's,
 * here as stand-ins with its keys; what each sends is tested in `packages/plugin-arranging`.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
// The arranging plugin's keyed commands, as stand-ins (ADR-0376).
import "./arrangingStandIns.ts";
import { ALIGN_SECTION } from "../src/blocks/shared/sections.ts";
import { choiceRows } from "../src/blocks/selectionToolbar.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { sheetRows } from "../src/keyboard/shortcutSheet.ts";
import { keyBoard } from "./keyboardHelpers.ts";

/**
 * Each align key: the letter, its physical key, and the edge it lines up on.
 */
const ALIGN_KEYS = [
  ["a", "KeyA", "left"],
  ["d", "KeyD", "right"],
  ["w", "KeyW", "top"],
  ["s", "KeyS", "bottom"],
  ["h", "KeyH", "center"],
  ["v", "KeyV", "middle"],
] as const;

Deno.test("align keys: Alt with A, D, W, S, H and V line the selection up on each edge", () => {
  const board = keyBoard({ selection: ["s1", "s2", "s3"] });
  for (const [key, code] of ALIGN_KEYS) {
    assertEquals(board.press(key, { altKey: true, code }), "handled", key);
  }
  assertEquals(board.log, ALIGN_KEYS.map(([, , edge]) => `align ${edge}`));
});

Deno.test("align keys: Alt+Shift+H and Alt+Shift+V space the selection out", () => {
  const board = keyBoard({ selection: ["s1", "s2", "s3"] });
  assertEquals(board.press("H", { altKey: true, shiftKey: true, code: "KeyH" }), "handled");
  assertEquals(board.press("V", { altKey: true, shiftKey: true, code: "KeyV" }), "handled");
  assertEquals(board.log, ["distribute horizontal", "distribute vertical"]);
});

Deno.test("align keys: by the letter typed on AZERTY and Dvorak, by the key on Cyrillic", () => {
  const board = keyBoard({ selection: ["s1", "s2"] });
  // AZERTY types A on the key US calls Q, and W on the key it calls Z.
  board.press("a", { altKey: true, code: "KeyQ" });
  board.press("w", { altKey: true, code: "KeyZ" });
  // Dvorak types D on the key US calls H.
  board.press("d", { altKey: true, code: "KeyH" });
  // A Russian layout types ф on the A key and м on the V key.
  board.press("ф", { altKey: true, code: "KeyA" });
  board.press("м", { altKey: true, code: "KeyV" });
  assertEquals(board.log, [
    "align left",
    "align top",
    "align right",
    "align left",
    "align middle",
  ]);
});

Deno.test("align keys: Option on macOS types a symbol on the letter's key, and the key aligns", () => {
  const board = keyBoard({ selection: ["s1", "s2", "s3"] }, "macos");
  // What a US Mac's Option layer types on each key: two letters, three symbols, a spacing mark.
  const typed = ["å", "∂", "∑", "ß", "˙", "√"];
  ALIGN_KEYS.forEach(([, code], index) => {
    assertEquals(board.press(typed[index], { altKey: true, code }), "handled", code);
  });
  // Option and Shift type Ó on H and ◊ on V.
  board.press("Ó", { altKey: true, shiftKey: true, code: "KeyH" });
  board.press("◊", { altKey: true, shiftKey: true, code: "KeyV" });
  assertEquals(board.log, [
    ...ALIGN_KEYS.map(([, , edge]) => `align ${edge}`),
    "distribute horizontal",
    "distribute vertical",
  ]);
});

Deno.test("align keys: nothing with nothing selected, lines alone, an edit open or mid-gesture", () => {
  const empty = keyBoard({ selection: [] });
  assertEquals(empty.press("a", { altKey: true, code: "KeyA" }), "ignored");
  const lines = keyBoard({ selection: [], connectors: ["c1"] });
  assertEquals(lines.press("a", { altKey: true, code: "KeyA" }), "ignored");
  // In an edit, Alt with a letter is the editor's (Option types å on macOS).
  const editing = keyBoard({ selection: ["s1", "s2"], editing: true });
  assertEquals(editing.press("a", { altKey: true, code: "KeyA" }), "ignored");
  const dragging = keyBoard({ selection: ["s1", "s2"], busy: true });
  dragging.press("a", { altKey: true, code: "KeyA" });
  dragging.press("H", { altKey: true, shiftKey: true, code: "KeyH" });
  const logs = [...empty.log, ...lines.log, ...editing.log, ...dragging.log];
  assertEquals(logs.filter((line) => /^(align|distribute)/.test(line)), []);
});

Deno.test("align keys: AltGr, Ctrl with Alt and a lone Alt run nothing", () => {
  const board = keyBoard({ selection: ["s1", "s2", "s3"] });
  // AltGr arrives as Ctrl and Alt, with AltGraph held or without: a Polish ą, never an align.
  board.press("ą", {
    ctrlKey: true,
    altKey: true,
    code: "KeyA",
    getModifierState: (key: string) => key === "AltGraph",
  });
  for (const [key, code] of ALIGN_KEYS.filter(([letter]) => letter !== "v" && letter !== "a")) {
    assertEquals(board.press(key, { ctrlKey: true, altKey: true, code }), "ignored", key);
  }
  assertEquals(board.press("Alt", { altKey: true, code: "AltLeft" }), "ignored");
  assertEquals(board.log, []);
  // Ctrl+Alt+V without AltGr is Paste style (#127, ADR-0183), never an align; Shift+H flips.
  board.press("v", { ctrlKey: true, altKey: true, code: "KeyV" });
  board.press("H", { shiftKey: true, code: "KeyH" });
  // Ctrl+Alt+A without AltGr opens the selected image's alt text (#1898), never an align left.
  board.press("a", { ctrlKey: true, altKey: true, code: "KeyA" });
  assertEquals(board.log, ["paste style", "flip horizontal", "alt text undefined"]);
});

Deno.test("align keys: Alt chords stay on with single-key shortcuts off", () => {
  const board = keyBoard({ selection: ["s1", "s2"] });
  board.singleKeys = false;
  assertEquals(board.press("a", { altKey: true, code: "KeyA" }), "handled");
  assertEquals(board.log, ["align left"]);
});

/**
 * A block, unlocked unless said.
 */
function block(id: string, locked = false): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "V",
    locked,
    lockedBy: locked ? { kind: "person", name: "Ana" } : null,
  };
}

Deno.test("align menu: each row shows the key that does what it does", () => {
  const blocks = [block("a"), block("b"), block("c")];
  const control = ALIGN_SECTION.controls[0];
  const choices = control !== undefined && "choices" in control.action
    ? control.action.choices
    : [];
  const rows = choiceRows(choices, { blocks }, undefined);
  const keyed = rows.filter((row) => row.kbd !== undefined);
  assertEquals(keyed.map((row) => [row.label, row.kbd]), [
    // The reference whiteboard's two rows of four (#1737): across, then down, each ending with its
    // distribute.
    ["Align left", "Alt A"],
    ["Align center", "Alt H"],
    ["Align right", "Alt D"],
    ["Distribute horizontally", "Alt Shift H"],
    ["Align top", "Alt W"],
    ["Align middle", "Alt V"],
    ["Align bottom", "Alt S"],
    ["Distribute vertically", "Alt Shift V"],
  ]);
  // The key map runs the same: each row's caption is the label of the key bound to its input.
  for (const row of keyed) {
    const [kind, value] = row.id.split(".");
    const command = kind === "align" ? "app.selection.align" : "app.selection.distribute";
    const input = kind === "align" ? { edge: value } : { axis: value };
    assertEquals(APP_KEY_MAP.label(command, input), row.kbd, row.id);
  }
  // Tidy up, the three Match rows (#1737) and Remove overlaps have no key.
  assertEquals(rows.filter((row) => row.kbd === undefined).map((row) => row.label), [
    "Tidy up",
    "Match width",
    "Match height",
    "Match size",
    "Remove overlaps",
  ]);
});

Deno.test("align sheet: the eight keys under Arrange, in the menu's words", () => {
  const rows = sheetRows(APP_KEY_MAP, "windows").filter((row) =>
    row.id.startsWith("app.selection.align") || row.id.startsWith("app.selection.distribute")
  );
  assertEquals(rows.map((row) => [row.title, row.keys.map((key) => key.label).join()]), [
    ["Align left", "Alt A"],
    ["Align right", "Alt D"],
    ["Align top", "Alt W"],
    ["Align bottom", "Alt S"],
    ["Align center", "Alt H"],
    ["Align middle", "Alt V"],
    ["Distribute horizontally", "Alt Shift H"],
    ["Distribute vertically", "Alt Shift V"],
  ]);
  assert(rows.every((row) => row.category === "Arrange" && row.contexts.join() === "selection"));
  assert(rows.every((row) => row.keys.every((key) => !key.single)), "no single key");
  const mac = sheetRows(APP_KEY_MAP, "macos").find((row) => row.title === "Align left");
  assertEquals(mac?.keys[0]?.label, "⌥ A");
});
