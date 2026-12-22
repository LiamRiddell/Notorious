/**
 * @module
 * Tests for keys typed while a block is being made (pass 10, ../src/editing/creationKeys.ts):
 * parity's repro, R, a click that places a shape and "ab" typed 14 ms later, before the board
 * answers with the block, for every kind that takes text. The keys are kept from the board and
 * land in the new block's text: through its edit on create, or through the edit typing opens on a
 * kind that waits selected. A kind that takes no text keeps nothing, Escape and keys after the
 * block arrived go on to the page, a refused add types nothing, and the kept keys are capped.
 */
import "#every-plugin-page";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { holdCreationKeys } from "../src/editing/creationKeys.ts";
import { createdRequest, keepsKeysOnCreate } from "../src/editing/entryRequests.ts";
import { MOST_PENDING_KEYS } from "../src/editing/pendingKeys.ts";
import { bodyField } from "../src/blocks/shared/fieldBehaviors.ts";
import { viewsInOrder } from "../src/blocks/registry.ts";
import { board, field, pressKeys } from "./editingFakes.ts";

/**
 * Every kind whose keys are kept while it is made.
 */
function textKinds(): string[] {
  return viewsInOrder().flatMap((view) => keepsKeysOnCreate(view.kind) ? [view.kind] : []);
}

/**
 * A key press as the page sends it, to read whether something took it.
 */
function press(key: string): Event {
  const fields = { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  return Object.assign(new Event("keydown", { cancelable: true }), fields);
}

Deno.test("creation keys: R, a click and ab typed at once land in the new block, every kind", () => {
  const kinds = textKinds();
  for (const named of ["shape", "sticky", "textBlock", "note"]) {
    assert(kinds.includes(named), named);
  }
  for (const kind of kinds) {
    // The click adds the block; "ab" comes 14 ms later, before the board answers with it.
    const held = holdCreationKeys(true);
    pressKeys(["a", "b"]);
    held.stop();
    // The board answers: the block is there, selected, and opens with the keys.
    const made = board(kind);
    const request = createdRequest(kind, made.block, held.keys);
    assert(request !== null, kind);
    assert(made.controller.enter({ item: "block", id: "b1" }, request, held.keys), kind);
    const link = made.controller.current()?.link;
    assert(link !== undefined, kind);
    const shown = field();
    link.attach(link.session.field, shown, bodyField("text.label", ""));
    made.fire();
    assertEquals(shown.text(), "ab", kind);
    made.controller.leave("escape");
  }
});

Deno.test("creation keys: the kept keys never reach the board, and Escape does", () => {
  const held = holdCreationKeys(true);
  const typed = press("a");
  const escape = press("Escape");
  dispatchEvent(typed);
  dispatchEvent(escape);
  held.stop();
  assert(typed.defaultPrevented, "a waits for the block");
  assertFalse(escape.defaultPrevented, "Escape is the page's");
  // Once the block arrived, keys go on to the page.
  const after = press("c");
  dispatchEvent(after);
  assertFalse(after.defaultPrevented);
});

Deno.test("creation keys: a kind that takes no text keeps nothing and opens nothing", () => {
  const silent = viewsInOrder().find((view) => !keepsKeysOnCreate(view.kind));
  assert(silent !== undefined, "some kind takes no text");
  const held = holdCreationKeys(keepsKeysOnCreate(silent.kind));
  const typed = press("v");
  dispatchEvent(typed);
  held.stop();
  assertFalse(typed.defaultPrevented, "the key goes on to the board's shortcuts");
  assertEquals(createdRequest(silent.kind, board(silent.kind).block, held.keys), null);
});

Deno.test("creation keys: a shape with no key typed only waits selected", () => {
  const held = holdCreationKeys(true);
  held.stop();
  assertEquals(createdRequest("shape", board("shape").block, held.keys), null);
  // An unknown kind and hostile names open nothing.
  for (const kind of ["", "__proto__", "constructor", "shape​"]) {
    assertEquals(createdRequest(kind, undefined, held.keys), null, kind);
    assertFalse(keepsKeysOnCreate(kind), kind);
  }
});

Deno.test("creation keys: a refused add types nothing, and at most the most keys are kept", () => {
  const held = holdCreationKeys(true);
  pressKeys(Array.from({ length: MOST_PENDING_KEYS + 50 }, () => "x"));
  held.stop();
  // The add was refused: no edit opens, and the keys go nowhere.
  const text = held.keys.takeLeadingText();
  assertEquals(text.length, MOST_PENDING_KEYS);
  assertEquals(held.keys.takeLeadingText(), "");
});

Deno.test("creation keys: a sticky or shape the board has not sent back yet still gets the keys typed as it was made", () => {
  for (const kind of ["sticky", "shape"]) {
    const held = holdCreationKeys(true);
    pressKeys(["a", "b"]);
    held.stop();
    // The add was answered before the block's patch: the scene has no block, so the edit waits
    // for it, with the text typed meanwhile as its seed and the rest of the keys kept.
    const request = createdRequest(kind, undefined, held.keys);
    assert(request !== null, `${kind} keeps what was typed for a block still on its way`);
    assertEquals(request.seed, "ab", kind);
  }
  // A kind that opens on create (a note, text) opens its edit, which waits for the block, with the
  // keys handed to it.
  const noted = holdCreationKeys(true);
  noted.stop();
  assert(createdRequest("note", undefined, noted.keys) !== null);
  // A kind that takes no text, and a name no kind has, drop the keys honestly: nothing opens.
  for (const kind of ["stroke", "image", "", "__proto__"]) {
    const held = holdCreationKeys(keepsKeysOnCreate(kind));
    held.stop();
    assertEquals(createdRequest(kind, undefined, held.keys), null, kind);
  }
});
