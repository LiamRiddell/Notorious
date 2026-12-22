/**
 * @module
 * Tests for starting an edit by typing on a selected block (#124): a sticky, a shape and a text
 * block take the key as their new text, a note adds it at the end of its body (the one named
 * exception of ADR-0417 T4, since one key replacing a whole document loses work) and a frame
 * never takes it; after Escape the keys go to the tools again; one undo inside the edit
 * brings the replaced text back; an IME's or a dead key's first press opens the block with its
 * text selected for the composition; a held key never opens it again; and keys from a field
 * elsewhere, with Ctrl or Cmd, or with no block that types selected, open nothing.
 */
import "#sticky-page";
import { assertEquals } from "@std/assert";
import { EditorSelection, EditorState } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { typedRequest } from "../src/editing/entryRequests.ts";
import { keyBoard, keyPress } from "./keyboardHelpers.ts";
import { resolveKey } from "../src/keyboard/resolveKey.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";

/**
 * A block of `kind` with its defaults filled in.
 */
function block(kind: string): SceneBlock {
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "Pack",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

Deno.test("type to edit: a sticky and a text block take the key, a note adds it; a frame never", () => {
  // A shape takes it too, on a page composed with the shapes plugin (its view's onType).
  for (const kind of ["sticky", "textBlock"]) {
    assertEquals(
      typedRequest(block(kind), "H"),
      { field: "text", entry: "replace", seed: "H" },
      kind,
    );
  }
  assertEquals(typedRequest(block("note"), "H"), { field: "text", entry: "append", seed: "H" });
  for (const kind of ["frame", "boardLink", "hologram", "__proto__"]) {
    assertEquals(typedRequest(block(kind), "H"), null, kind);
  }
  assertEquals(typedRequest(undefined, "H"), null);
});

Deno.test("type to edit: a composition's first press selects the text instead of replacing it", () => {
  assertEquals(typedRequest(block("sticky"), ""), { field: "text", entry: "select-all" });
  // A note's composition goes at the end of its body, its text kept.
  assertEquals(typedRequest(block("note"), ""), { field: "text", entry: "end" });
});

Deno.test("type to edit: one undo inside the edit brings back the text the key replaced", () => {
  // The replacement the edit makes when it opens: the whole text for the key, the caret after it.
  const opened = EditorState.create({ doc: "Pack a hat", extensions: [history()] });
  const typed = opened.update({
    changes: { from: 0, to: opened.doc.length, insert: "H" },
    selection: EditorSelection.cursor(1),
    userEvent: "input.type",
  }).state;
  assertEquals(typed.doc.toString(), "H");
  let after = typed;
  undo({ state: typed, dispatch: (transaction) => void (after = transaction.state) });
  assertEquals(after.doc.toString(), "Pack a hat");
});

Deno.test("type to edit: an IME or a dead key opens the sticky, its text selected for the composition", () => {
  const board = keyBoard({ selection: ["s1"], typing: true });
  assertEquals(board.press("Process"), "handled");
  assertEquals(board.press("Dead"), "handled");
  assertEquals(board.press("v", { isComposing: true }), "handled");
  // AltGr with a dead key is typing too; Ctrl or Cmd with one is not.
  assertEquals(board.press("Dead", { ctrlKey: true, altKey: true }), "handled");
  assertEquals(board.press("Process", { ctrlKey: true }), "ignored");
  assertEquals(board.press("Process", { metaKey: true }), "ignored");
  assertEquals(board.log, ["type ", "type ", "type ", "type "]);
  // With nothing that types selected, a composition is the IME's alone.
  const note = keyBoard({ selection: ["n1"] });
  for (const key of ["Process", "Dead"]) assertEquals(note.press(key), "ignored", key);
  assertEquals(note.log, []);
});

Deno.test("type to edit: a held key never opens the sticky again, and a field elsewhere keeps its keys", () => {
  const held = keyBoard({ selection: ["s1"], typing: true });
  assertEquals(held.press("x", { repeat: true }), "ignored");
  // A held key the board binds (Q locks the tool, #175) is swallowed, never run again or typed.
  assertEquals(held.press("q", { repeat: true }), "handled");
  assertEquals(held.press("Process", { repeat: true }), "ignored");
  assertEquals(held.log, []);
  // A key typed in a field outside the board is the field's: the board reads it as editing.
  const context = {
    scope: "editing" as const,
    busy: false,
    singleKeys: true,
    canTypeInto: () => true,
    available: () => true,
  };
  for (const key of ["h", "Process", "Dead"]) {
    assertEquals(resolveKey(keyPress(key), APP_KEY_MAP, context), undefined, key);
  }
});

Deno.test("type to edit: once Escape clears a new block, a letter arms its tool again", () => {
  // A new shape waits selected: a letter types into it, as the reference whiteboard does (T4, T7).
  const selected = {
    scope: "selection" as const,
    busy: false,
    singleKeys: true,
    canTypeInto: () => true,
    available: () => true,
  };
  assertEquals(resolveKey(keyPress("r"), APP_KEY_MAP, selected), { kind: "type", text: "r" });
  // Escape clears it: the same letter is the tools' again, never typed into the shape, where
  // the reference whiteboard typed the R that armed the rectangle into the oval.
  const cleared = { ...selected, scope: "canvas" as const, canTypeInto: () => false };
  // N arms the sticky tool on this page, as S arms the shape tool where the shapes plugin is.
  const action = resolveKey(keyPress("n"), APP_KEY_MAP, cleared);
  assertEquals(action?.kind, "command");
  assertEquals(resolveKey(keyPress("r"), APP_KEY_MAP, cleared)?.kind === "type", false);
});
