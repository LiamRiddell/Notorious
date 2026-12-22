/**
 * @module
 * Stepping into and out of groups from the keyboard (#189, ADR-0133): Enter with one group
 * selected enters it, its first member selected (#1822), Escape with the selection inside a group selects the group, one
 * level each time, and a second Escape at the top clears the selection; Ctrl+Shift+Down and
 * Ctrl+Shift+Up step in and out as they do for frames. `enteredGroup` names the group the
 * selection is inside.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { enteredGroup, InputError } from "@notorious/commands";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { keyBoard } from "./keyboardHelpers.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * Group g holds group h and note n3; h holds notes n1 and n2.
 */
const NESTED = { g: ["h", "n3"], h: ["n1", "n2"] };

Deno.test("group steps: Enter on a group enters it, the first member selected; on a note it edits", () => {
  const board = keyBoard({ selection: ["g"], groups: NESTED });
  assertEquals(board.press("Enter"), "handled");
  assertEquals(board.state.selection, ["h"]);
  assertEquals(board.log.at(-1), "show h");
  board.press("Enter");
  assertEquals(board.state.selection, ["n1"]);
  // A note edits: Enter opens its edit and keeps the selection.
  board.press("Enter");
  assertEquals(board.state.selection, ["n1"]);
  assertEquals(board.log.at(-1), "edit n1");
  const note = keyBoard({ selection: ["n1"], groups: NESTED });
  note.press("Enter");
  assertEquals(note.log.at(-1), "edit n1");
});

Deno.test("group steps: Escape climbs out one group at a time, then clears", () => {
  const board = keyBoard({ selection: ["n1"], groups: NESTED });
  board.press("Escape");
  assertEquals(board.state.selection, ["h"]);
  board.press("Escape");
  assertEquals(board.state.selection, ["g"]);
  board.press("Escape");
  assertEquals(board.state.selection, []);
  // Members of one group selected together step out to it as one.
  const both = keyBoard({ selection: ["n1", "n2"], groups: NESTED });
  both.press("Escape");
  assertEquals(both.state.selection, ["h"]);
  // Blocks from different groups have entered none: Escape clears.
  const split = keyBoard({ selection: ["n1", "n3"], groups: NESTED });
  split.press("Escape");
  assertEquals(split.state.selection, []);
});

Deno.test("group steps: Ctrl+Shift+Down and Ctrl+Shift+Up step into and out of a group", () => {
  const board = keyBoard({ selection: ["h"], groups: NESTED });
  board.press("ArrowDown", { ctrlKey: true, shiftKey: true });
  assertEquals(board.state.selection, ["n1", "n2"]);
  board.press("ArrowUp", { ctrlKey: true, shiftKey: true });
  assertEquals(board.state.selection, ["h"]);
  board.press("Enter", { shiftKey: true });
  assertEquals(board.state.selection, ["g"]);
});

Deno.test("entered group: the group every selected block sits directly in, or null", () => {
  const source = recordingPort({ groups: NESTED }).port.selectionSource();
  assertEquals(enteredGroup(source, ["n1", "n2"]), "h");
  assertEquals(enteredGroup(source, ["h", "n3"]), "g");
  assertEquals(enteredGroup(source, ["g"]), null);
  assertEquals(enteredGroup(source, ["n1", "n3"]), null);
  assertEquals(enteredGroup(source, []), null);
  assertEquals(enteredGroup(source, ["missing"]), null);
  // Notes on the open board have entered nothing.
  const open = recordingPort().port.selectionSource();
  assertEquals(enteredGroup(open, ["n1", "n2"]), null);
});

Deno.test("hostile: prototype words as groups or members enter nothing", async () => {
  await expectPrototypeUntouched(() => {
    const source = recordingPort({ groups: NESTED }).port.selectionSource();
    assertEquals(enteredGroup(source, [...PROTOTYPE_WORDS]), null);
    for (const word of PROTOTYPE_WORDS) {
      const board = keyBoard({ selection: [word], groups: NESTED });
      board.press("Enter");
      board.press("Escape");
      assertEquals(board.state.selection, [], word);
    }
  });
});

/**
 * Runs `app.selection.enter_group` with `input` on a board of the nested groups with `selection`
 * selected, and answers the recording of it.
 */
function entered(selection: readonly string[], input: unknown) {
  const recording = recordingPort({ selection, groups: NESTED });
  new PageCommands(recording.port).run("app.selection.enter_group", input);
  return recording;
}

Deno.test("group steps: app.selection.enter_group enters the one selected or a named group, or says why", () => {
  assertEquals(entered(["n3"], { group: "h" }).state.selection, ["n1"]);
  assertEquals(entered(["h"], {}).state.selection, ["n1"]);
  // A note is no group, two blocks are no one group, and nothing selected enters nothing.
  for (const selection of [["n1"], ["g", "n1"], []]) {
    const board = entered(selection, {});
    assertEquals(board.state.selection, selection);
    assertEquals(board.log.at(-1), "say Select one group to enter it");
  }
  // A block that is no group, a gone one and prototype names enter nothing.
  for (const group of ["n1", "gone", ...PROTOTYPE_WORDS]) {
    const board = entered(["g"], { group });
    assertEquals(board.state.selection, ["g"], group);
    assertEquals(board.log.at(-1), "say Select one group to enter it", group);
  }
});

Deno.test("group steps: a look-alike or oversized group id is refused by name", () => {
  for (const group of ["h​", "а", "g".repeat(65), "<b>", 7]) {
    assertThrows(() => entered(["g"], { group }), InputError, "group");
  }
});
