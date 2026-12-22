/**
 * @module
 * The keyboard map on every alpha kind (#1815, rules K1 to K4, E2, X1 and T3 of ADR-0417): with
 * one block of any alpha kind selected, every board key means the same command, so a key learned
 * on a sticky works on a frame. The nudges, Ctrl and an arrow, Tab, Shift+Tab, Enter, F2, Delete,
 * Ctrl+D, Alt and an arrow and Alt+Shift and an arrow resolve alike on every kind; a letter types
 * into a kind that takes typing and stays the board's on one that does not (the ADR-0417
 * addendum, #2083); a chord or a held key never types; and the Shortcuts sheet lists each key.
 */
import "#every-plugin-page";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { type KeyAction, type KeyContext, resolveKey } from "../src/keyboard/resolveKey.ts";
import { sheetRows } from "../src/keyboard/shortcutSheet.ts";
import { typedRequest } from "../src/editing/entryRequests.ts";
import { viewsInOrder } from "../src/blocks/registry.ts";
import { keyPress } from "./keyboardHelpers.ts";
import { ALPHA_KINDS } from "./alphaKinds.ts";

/**
 * A block of `kind` as the board draws it, holding no text.
 */
function blockOf(kind: string): SceneBlock {
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The context of one selected block of `kind`: every command available, and typing going into
 * the block when its kind takes typing, as the board asks (`canTypeInto`).
 */
function selectedOne(kind: string): KeyContext {
  return {
    scope: "selection",
    busy: false,
    singleKeys: true,
    canTypeInto: () => typedRequest(blockOf(kind), "") !== null,
    available: () => true,
  };
}

/**
 * The board keys that must mean one thing on every kind: the key and its modifiers.
 */
const BOARD_KEYS: readonly [string, Record<string, boolean>][] = [
  ["ArrowRight", {}],
  ["ArrowRight", { shiftKey: true }],
  ["ArrowRight", { ctrlKey: true }],
  ["ArrowRight", { altKey: true }],
  ["ArrowRight", { altKey: true, shiftKey: true }],
  ["Tab", {}],
  ["Tab", { shiftKey: true }],
  ["Enter", {}],
  ["F2", {}],
  ["Delete", {}],
  ["d", { ctrlKey: true }],
];

/**
 * What a press resolves to, as text that compares: its command and input, or its kind.
 */
function meaning(action: KeyAction | undefined): string {
  if (action === undefined) return "nothing";
  if (action.kind === "command") return `${action.command} ${JSON.stringify(action.input)}`;
  return action.kind;
}

/**
 * The alpha kinds this page composes, each with a view.
 */
function kinds(): string[] {
  const viewed = new Set<string>(viewsInOrder().map((view) => view.kind));
  return ALPHA_KINDS.filter((kind) => viewed.has(kind));
}

Deno.test("key map every kind: each board key means one command on every alpha kind", () => {
  const all = kinds();
  assert(all.length >= 9, all.join());
  for (const [key, modifiers] of BOARD_KEYS) {
    const meanings = all.map((kind) =>
      meaning(resolveKey(keyPress(key, modifiers), APP_KEY_MAP, selectedOne(kind)))
    );
    const [first] = meanings;
    assert(first !== undefined && first !== "nothing", `${key} ${JSON.stringify(modifiers)}`);
    const named = all.map((kind, at) => `${kind}: ${meanings[at]}`).join("; ");
    assertEquals(new Set(meanings).size, 1, `${key} ${JSON.stringify(modifiers)}: ${named}`);
  }
});

Deno.test("key map every kind: a letter types into a kind that takes typing, else is the board's", () => {
  for (const kind of kinds()) {
    const typing = typedRequest(blockOf(kind), "") !== null;
    for (const letter of ["c", "r", "n", "t"]) {
      const action = resolveKey(keyPress(letter), APP_KEY_MAP, selectedOne(kind));
      if (typing) assertEquals(action, { kind: "type", text: letter }, `${letter} into ${kind}`);
      else assert(action?.kind !== "type", `${letter} on ${kind} is the board's`);
    }
  }
  // Text goes into the kinds the interaction model names, never into a drawing or a picture.
  const typed = kinds().filter((kind) => typedRequest(blockOf(kind), "") !== null);
  for (const kind of ["sticky", "note", "textBlock", "shape"]) assert(typed.includes(kind), kind);
  for (const kind of ["stroke", "image"]) assert(!typed.includes(kind), kind);
});

Deno.test("key map every kind: a chord or a held letter never types", () => {
  for (const kind of kinds()) {
    for (const modifiers of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      const action = resolveKey(keyPress("c", modifiers), APP_KEY_MAP, selectedOne(kind));
      assert(action?.kind !== "type", `${kind} ${JSON.stringify(modifiers)}`);
    }
    const held = resolveKey(keyPress("c", { repeat: true }), APP_KEY_MAP, selectedOne(kind));
    assert(held?.kind !== "type", `${kind}: a held letter types nothing more`);
  }
});

Deno.test("key map every kind: the Shortcuts sheet lists the command of every one of these keys", () => {
  const listed = new Set(sheetRows(APP_KEY_MAP, "windows").map((row) => row.id.split(":")[0]));
  for (const [key, modifiers] of BOARD_KEYS) {
    const action = resolveKey(keyPress(key, modifiers), APP_KEY_MAP, selectedOne("sticky"));
    assert(action?.kind === "command", key);
    assert(listed.has(action.command), `the sheet lists ${action.command}`);
  }
});
