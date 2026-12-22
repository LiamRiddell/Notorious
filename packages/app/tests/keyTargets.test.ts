/**
 * @module
 * A key's target filled when it runs (ADR-0428): the one selected block's id goes into the
 * target field; with none or several selected the key is refused (null), and a key with no
 * target runs with its input as it is.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import "#connectors-page";
import { targetedInput } from "../src/keyboard/boardKeys.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { keyBoard } from "./keyboardHelpers.ts";
import { recordingPort } from "./recordingPort.ts";

Deno.test("key targets: the one selected block fills the target field", () => {
  assertEquals(targetedInput({ side: "top" }, "id", ["a"]), { side: "top", id: "a" });
  assertEquals(targetedInput(undefined, "id", ["a"]), { id: "a" });
});

Deno.test("key targets: none or several selected refuses the key", () => {
  assertEquals(targetedInput({ side: "top" }, "id", []), null);
  assertEquals(targetedInput({ side: "top" }, "id", ["a", "b"]), null);
});

Deno.test("key targets: a key with no target runs with its input as it is", () => {
  const input = { direction: "up" };
  assertEquals(targetedInput(input, undefined, ["a", "b"]), input);
});

Deno.test("key targets: a selected id named like an inherited property is only a value", () => {
  for (const id of PROTOTYPE_WORDS) {
    assertEquals(targetedInput({}, "id", [id]), { id });
  }
  assertEquals(Object.hasOwn(Object.prototype, "id"), false);
});

Deno.test("key targets: Alt+Shift and an arrow reach the command with one block selected (#1726)", () => {
  const one = keyBoard({ selection: ["n1"] });
  assertEquals(
    one.press("ArrowRight", { altKey: true, shiftKey: true, code: "ArrowRight" }),
    "handled",
  );
  // The key runs the edit with the selected block's id in it, and says nothing.
  assertEquals(one.log.filter((line) => line.startsWith("say ")), []);
  assertEquals(one.log.some((line) => line.includes("add_connected")), true, one.log.join("|"));
});

Deno.test("key targets: Alt+Shift and an arrow with two selected say to select one block", () => {
  const two = keyBoard({ selection: ["n1", "n2"] });
  two.press("ArrowRight", { altKey: true, shiftKey: true, code: "ArrowRight" });
  assertEquals(two.log.filter((line) => line.startsWith("say ")).length, 1);
  assertEquals(two.log.some((line) => line.includes("add_connected")), false);
  // With nothing selected the key is not bound at all, so it says and runs nothing.
  const none = keyBoard({ selection: [] });
  none.press("ArrowRight", { altKey: true, shiftKey: true, code: "ArrowRight" });
  assertEquals(none.log.filter((line) => line.includes("add_connected")), []);
});

Deno.test("key targets: a quick create key runs the dot's own path so the new block is selected (#1726)", () => {
  const made: string[] = [];
  const recording = recordingPort({ selection: ["n1"] });
  const commands = new PageCommands({
    ...recording.port,
    quickCreate: (block, side) => void made.push(`${block} ${side}`),
  });
  commands.run("board.block.add_connected", { id: "n1", side: "right" });
  assertEquals(made, ["n1 right"]);
  assertEquals(recording.log.some((line) => line.includes("add_connected")), false);
  // An option the dot does not take, a side that is no side or an id that is no text is the
  // plain edit, which the board validates and may refuse.
  for (
    const input of [
      { id: "n1", side: "right", connect: false },
      { id: "n1", side: "right", line: { color: "red" } },
    ]
  ) commands.run("board.block.add_connected", input);
  assertEquals(made, ["n1 right"]);
  for (const side of ["diagonal", "", 7, null, ...PROTOTYPE_WORDS]) {
    try {
      commands.run("board.block.add_connected", { id: "n1", side });
    } catch (error) {
      assertEquals(String(error).length > 0, true);
    }
  }
  assertEquals(made, ["n1 right"]);
});

Deno.test("key targets: Ctrl+PageUp and Ctrl+PageDown move a selected mind map node among its siblings (#1832)", () => {
  for (const key of ["PageUp", "PageDown"]) {
    const one = keyBoard({ selection: ["n1"] });
    assertEquals(one.press(key, { ctrlKey: true, code: key }), "handled", key);
    assertEquals(one.log.includes("board.mindmap.reorder"), true, one.log.join("|"));
  }
  // Several selected say to select one block, and nothing selected binds nothing.
  const two = keyBoard({ selection: ["n1", "n2"] });
  two.press("PageDown", { ctrlKey: true, code: "PageDown" });
  assertEquals(two.log.filter((line) => line.startsWith("say ")).length, 1);
  assertEquals(two.log.some((line) => line.includes("mindmap.reorder")), false);
});

Deno.test("key targets: on a layout whose AltGr is Ctrl and Alt, the page keys still reorder and AltGr with them reorders nothing (#1832)", () => {
  // Ctrl+Alt is what AltGr sends, so the registry refuses it as a chord: the reorder keys carry no
  // Alt, and a press that has Ctrl and Alt together (AltGr, which types a character on those
  // layouts) is never read as one of them.
  const typed = keyBoard({ selection: ["n1"] });
  typed.press("PageDown", { ctrlKey: true, altKey: true, code: "PageDown" });
  assertEquals(
    typed.log.some((line) => line.includes("mindmap.reorder")),
    false,
    typed.log.join("|"),
  );
  const plain = keyBoard({ selection: ["n1"] });
  plain.press("PageDown", { ctrlKey: true, code: "PageDown" });
  assertEquals(plain.log.some((line) => line.includes("mindmap.reorder")), true);
});
