/**
 * @module
 * Tests for keys typed right after a double click opens an edit (parity_10): parity's repro, a
 * double click and then two key presses within 10 ms, before the field is on screen, for every
 * kind that edits. The keys land in the field when its measure frame never comes and when the
 * field is remade before its caret is placed, once only, and nowhere once the edit is left.
 */
import "#every-plugin-page";
import { assert, assertEquals } from "@std/assert";
import { PLACE_LATEST_MS } from "../src/editing/sessionLink.ts";
import { bodyField } from "../src/blocks/shared/fieldBehaviors.ts";
import { viewsInOrder } from "../src/blocks/registry.ts";
import { board, field, pressKeys } from "./editingFakes.ts";

/**
 * The kinds whose view opens an edit: every one a double click edits.
 */
function editingKinds(): string[] {
  return viewsInOrder().flatMap((view) => view.editing === null ? [] : [view.kind]);
}

/**
 * Opens an edit of the block as a double click does, at a point, and presses c and d at once.
 */
function doubleClickThenType(kind: string) {
  const made = board(kind);
  assert(made.controller.enter({ item: "block", id: "b1" }, {
    entry: "pointer",
    caret: { x: 10, y: 10 },
  }));
  pressKeys(["c", "d"]);
  const link = made.controller.current()?.link;
  assert(link !== undefined, kind);
  return { ...made, link, name: link.session.field };
}

Deno.test("double click keys: every kind that edits has its keys typed before its field exists", () => {
  const kinds = editingKinds();
  assert(kinds.length >= 5, kinds.join(","));
  for (const kind of kinds) {
    const { controller, link, name, fire } = doubleClickThenType(kind);
    // The field's measure frame never comes (a busy page, a window behind others).
    const shown = field();
    link.attach(name, shown, bodyField("text.label", ""));
    assertEquals(shown.text(), "", `${kind} waits for its caret`);
    fire();
    assertEquals(shown.text(), "cd", kind);
    controller.leave("escape");
  }
});

Deno.test("double click keys: a field remade before its caret is placed takes the keys", () => {
  for (const kind of editingKinds()) {
    const { controller, link, name, fire } = doubleClickThenType(kind);
    // The block redraws as the edit opens, and its editor mounts again.
    const first = field();
    const detach = link.attach(name, first, bodyField("text.label", ""));
    first.gone();
    detach();
    const second = field();
    link.attach(name, second, bodyField("text.label", ""));
    fire();
    assertEquals(first.text(), "", kind);
    assertEquals(second.text(), "cd", kind);
    controller.leave("escape");
  }
});

Deno.test("double click keys: the fallback types the keys once, and later keys go to the field", () => {
  for (const kind of editingKinds()) {
    const { controller, link, name, fire, timers } = doubleClickThenType(kind);
    const shown = field();
    link.attach(name, shown, bodyField("text.label", ""));
    assert([...timers.values()].includes(PLACE_LATEST_MS), kind);
    fire();
    fire();
    assertEquals(shown.text(), "cd", `${kind} types the keys once`);
    const later = { key: "e", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    assertEquals(link.buffer(later), false, kind);
    controller.leave("escape");
  }
});

Deno.test("double click keys: an edit left before its caret is placed types nothing", () => {
  const [kind] = editingKinds();
  assert(kind !== undefined);
  const { controller, link, name, fire } = doubleClickThenType(kind);
  const shown = field();
  link.attach(name, shown, bodyField("text.label", ""));
  controller.leave("escape");
  fire();
  assertEquals(shown.text(), "");
});

Deno.test("double click keys: text the browser inserts before the caret is placed is kept, in order, and typed once", () => {
  for (const kind of editingKinds()) {
    const { controller, link, name, fire } = doubleClickThenType(kind);
    // A paste or dictation arrives as an input event before the field is on screen.
    const early = Object.assign(new Event("beforeinput", { cancelable: true }), {
      inputType: "insertText",
      data: "ef",
    });
    dispatchEvent(early);
    assertEquals(early.defaultPrevented, true, `${kind} keeps the text`);
    const shown = field();
    link.attach(name, shown, bodyField("text.label", ""));
    fire();
    assertEquals(shown.text(), "cdef", `${kind} types the text after the keys, once`);
    // Once the caret is placed the field takes input itself: nothing is kept or stopped.
    const later = Object.assign(new Event("beforeinput", { cancelable: true }), {
      inputType: "insertText",
      data: "g",
    });
    dispatchEvent(later);
    assertEquals(later.defaultPrevented, false, kind);
    controller.leave("escape");
  }
});

Deno.test("double click keys: fault: an input event after the edit is left, or a composition, is never kept", () => {
  const [kind] = editingKinds();
  assert(kind !== undefined);
  const { controller } = doubleClickThenType(kind);
  const composing = Object.assign(new Event("beforeinput", { cancelable: true }), {
    inputType: "insertCompositionText",
    data: "x",
  });
  dispatchEvent(composing);
  assertEquals(composing.defaultPrevented, false);
  controller.leave("escape");
  const after = Object.assign(new Event("beforeinput", { cancelable: true }), {
    inputType: "insertText",
    data: "y",
  });
  dispatchEvent(after);
  assertEquals(after.defaultPrevented, false);
});

Deno.test("double click keys: the caret goes to the place under the pointer when nothing was typed first", () => {
  for (const kind of editingKinds()) {
    const { controller, link, name, fire } = doubleClickThenType(kind);
    const shown = Object.assign(field(), { posAtCoords: () => 2 });
    shown.dispatch({ changes: { from: 0, insert: "Hello" } });
    link.attach(name, shown, bodyField("text.label", ""));
    fire();
    // The keys kept for the field go in at the pointer's place.
    assertEquals(shown.text(), "Hecdllo", kind);
    controller.leave("escape");
  }
});

Deno.test("double click keys: text put into the field before its caret is placed keeps the caret where it left it", () => {
  for (const kind of editingKinds()) {
    const { controller, link, name, fire } = doubleClickThenType(kind);
    const shown = Object.assign(field(), { posAtCoords: () => 2 });
    shown.dispatch({ changes: { from: 0, insert: "Hello" } });
    link.attach(name, shown, bodyField("text.label", ""));
    // A line and a slash typed straight into the field, as a script or a tool does, with the
    // measure frame still to come: the late placement must not pull the caret off them.
    shown.dispatch({
      changes: { from: 5, insert: "\n/" },
      selection: { anchor: 7 },
      userEvent: "input.type",
    });
    fire();
    assertEquals(shown.state.selection.main.head, 9, `${kind}: the caret stays after the slash`);
    assertEquals(shown.text(), "Hello\n/cd", `${kind}: the kept keys follow the typed text`);
    controller.leave("escape");
  }
});

Deno.test("double click keys: fault: text typed early, then the fallback timer, places nothing twice", () => {
  const [kind] = editingKinds();
  assert(kind !== undefined);
  const { controller, link, name, fire } = doubleClickThenType(kind);
  const shown = field();
  link.attach(name, shown, bodyField("text.label", ""));
  shown.dispatch({ changes: { from: 0, insert: "x" }, selection: { anchor: 1 } });
  fire();
  fire();
  assertEquals(shown.text(), "xcd");
  assertEquals(
    link.buffer({ key: "e", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }),
    false,
  );
  controller.leave("escape");
});
