/**
 * @module
 * The person's copy of a style (#127, ADR-0183): Ctrl+Alt+C and Ctrl+Alt+V read by the key's place
 * on any layout, never while AltGr is held (a Polish ć or a German @ stays typing), nor with
 * Shift, the Win key or a key other than C and V; Cmd+Option on macOS. Copy style keeps the first
 * selected block's style; Paste style sets it as one `board.style.paste` on the selected blocks
 * not locked or held, naming the fields no block took in a quiet notice; nothing happens with
 * nothing selected; before a copy it says to copy first; every block locked says so.
 */
import "#sticky-page";
import { assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { ctrlAltChord, type KeyPress, pressChords } from "../src/keyboard/keyPress.ts";
import {
  COPY_FIRST,
  copyStyle,
  notPasted,
  pasteStyle,
  type StyleClipboardHost,
} from "../src/styleClipboard.ts";
import { lockedSkipped } from "../src/lockSelection.ts";
import { useBoardStore } from "../src/store/boardStore.ts";

/**
 * A press with every modifier up but those given.
 */
function keyed(fields: Partial<KeyPress>): KeyPress {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...fields,
  };
}

Deno.test("style keys: Ctrl+Alt+C and V by the key's place, never under AltGr", () => {
  const press = keyed({ key: "c", code: "KeyC", ctrlKey: true, altKey: true });
  assertEquals(ctrlAltChord(press), "Ctrl+Alt+C");
  assertEquals(pressChords(press), ["Ctrl+Alt+C"]);
  // On a layout of another script that types something else there, the key's place still decides.
  assertEquals(ctrlAltChord({ ...press, key: "с" }), "Ctrl+Alt+C");
  // Windows reports AltGr as Ctrl and Alt, so a Latin character with a mark there is AltGr
  // typing (Polish AltGr+C is "ć"), not the chord (#2530); on macOS Cmd with Option types
  // nothing, so the place alone says.
  assertEquals(ctrlAltChord({ ...press, key: "ć" }), null);
  assertEquals(
    ctrlAltChord(keyed({ key: "ć", code: "KeyC", metaKey: true, altKey: true }), "macos"),
    "Ctrl+Alt+C",
  );
  assertEquals(ctrlAltChord({ ...press, key: "v", code: "KeyV" }), "Ctrl+Alt+V");
  // AltGr typing, Shift, the Win key and other letters are not a style's keys.
  assertEquals(ctrlAltChord({ ...press, altGraph: true }), null);
  assertEquals(pressChords({ ...press, key: "ć", altGraph: true }), []);
  assertEquals(ctrlAltChord({ ...press, shiftKey: true }), null);
  assertEquals(ctrlAltChord({ ...press, metaKey: true }), null);
  assertEquals(ctrlAltChord({ ...press, code: "KeyX", key: "x" }), null);
  assertEquals(ctrlAltChord({ ...press, isComposing: true }), null);
  // An AltGr letter that is not C or V is still typing.
  assertEquals(pressChords({ ...press, key: "@", code: "KeyQ" }), []);
  // Cmd+Option on macOS.
  const mac = keyed({ key: "c", code: "KeyC", metaKey: true, altKey: true });
  assertEquals(ctrlAltChord(mac, "macos"), "Ctrl+Alt+C");
  assertEquals(ctrlAltChord({ ...mac, ctrlKey: true }, "macos"), null);
});

/**
 * A block of `kind` with `style`.
 */
function block(
  id: string,
  kind: string,
  style: Readonly<Record<string, unknown>> = NO_STYLE,
  locked = false,
): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 160,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style,
    z: "",
    locked,
    lockedBy: null,
  };
}

/**
 * A host over `blocks`, `selection` selected and `held` held by Ada, recording what it runs and
 * says.
 */
function hostOf(
  blocks: readonly SceneBlock[],
  selection: readonly string[],
  held: readonly string[] = [],
) {
  const pasted: unknown[] = [];
  const said: string[] = [];
  const host: StyleClipboardHost = {
    selection,
    block: (id) => blocks.find((each) => each.id === id),
    lockedBy: (id) => held.includes(id) ? "Ada" : undefined,
    paste: (ids, style) => void pasted.push({ ids, style }),
    say: (message) => void said.push(`say ${message}`),
    notify: (message) => void said.push(`notice ${message}`),
  };
  return { host, pasted, said };
}

Deno.test("style clipboard: copy keeps the first block's style; paste sets it as one change", () => {
  useBoardStore.getState().reset();
  const blocks = [
    block("n1", "note", { fill: "#1a2b3c", border: "red" }),
    block("s1", "sticky"),
    block("f1", "frame"),
  ];
  // Nothing selected: nothing happens, and nothing is said.
  const none = hostOf(blocks, []);
  assertEquals([copyStyle(none.host), pasteStyle(none.host), none.said], [false, false, []]);
  // Before a copy, Paste style says to copy first.
  const early = hostOf(blocks, ["s1"]);
  assertEquals(pasteStyle(early.host), false);
  assertEquals(early.said, [`notice ${COPY_FIRST}`]);
  assertEquals(copyStyle(hostOf(blocks, ["n1", "s1"]).host), true);
  assertEquals(useBoardStore.getState().styleClipboard?.kind, "note");
  const onto = hostOf(blocks, ["s1", "f1"]);
  assertEquals(pasteStyle(onto.host), true);
  assertEquals(onto.pasted.length, 1, "one change");
  // The frame took the custom fill; the sticky took neither it nor the border.
  assertEquals(onto.said.length, 1);
  assertEquals(onto.said[0]?.startsWith("notice Not pasted: "), true, onto.said[0]);
});

Deno.test("style clipboard: locked and held blocks are left out, and said", () => {
  useBoardStore.getState().reset();
  const blocks = [block("n1", "note", { fill: "pink" }), block("n2", "note", {}, true)];
  copyStyle(hostOf(blocks, ["n1"]).host);
  const some = hostOf([...blocks, block("n3", "note")], ["n2", "n3"]);
  assertEquals(pasteStyle(some.host), true);
  assertEquals(some.pasted, [{
    ids: ["n3"],
    style: useBoardStore.getState().styleClipboard?.style,
  }]);
  assertEquals(some.said, [`notice ${lockedSkipped()}`]);
  const all = hostOf(blocks, ["n2", "n1"], ["n1"]);
  assertEquals(pasteStyle(all.host), false);
  assertEquals(all.said, [`say ${lockedSkipped()}`]);
});

Deno.test("style clipboard: the fields no block took are named in words", () => {
  const kept = { kind: "note", style: { fill: "white", shape: "circle", fontFamily: "sans" } };
  assertEquals(notPasted(kept, [{ kind: "sticky" }]), ["fill", "shape"]);
  // A note takes the fill and the font, and no outline, which only a shape takes.
  assertEquals(notPasted(kept, [{ kind: "note" }]), ["shape"]);
  assertEquals(notPasted(kept, []), ["fill", "shape", "font"]);
});
