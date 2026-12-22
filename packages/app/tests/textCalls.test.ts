/**
 * @module
 * The tests' text command reader: it reads what the board reads, refuses by name what the
 * board refuses, and its raw form keeps what a convergence test types on purpose.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { ValidationError } from "@notorious/validation";
import { rawTextCallInput, textCallInput } from "./textCalls.ts";

Deno.test("text calls: an insert, a delete and a rename read as the board reads them", () => {
  const insert = { command: "board.text.insert", input: { id: "n1", at: 2, text: "hat" } };
  assertEquals(textCallInput(insert), { at: 2, text: "hat" });
  const remove = { command: "board.text.delete", input: { id: "n1", at: 0, length: 4 } };
  assertEquals(textCallInput(remove), { at: 0, length: 4 });
  assertEquals(textCallInput({ command: "board.block.rename", input: { title: "" } }), {
    title: "",
  });
});

Deno.test("text calls: hostile: what the board refuses is refused by command and field", async () => {
  const broken = { command: "board.text.insert", input: { at: 0, text: "\ud83d" } };
  const error = assertThrows(() => textCallInput(broken), ValidationError);
  assertEquals(error.path, "board.text.insert.text");
  // The raw form keeps half a character, for a test that types one on purpose.
  assertEquals(rawTextCallInput(broken).text, "\ud83d");
  await expectPrototypeUntouched(() => {
    for (const value of VALUE_EDGES) {
      const call = { command: "board.text.delete", input: { at: value, length: value } };
      const raw = rawTextCallInput(call);
      assertEquals(raw.at, typeof value === "number" ? value : undefined, typeof value);
    }
    for (const word of PROTOTYPE_WORDS) {
      const input = JSON.parse(`{"at": 1, "${word}": {"at": 2}}`);
      assertEquals(textCallInput({ command: "board.text.insert", input }).at, 1, word);
      assertEquals(rawTextCallInput({ command: "board.text.insert", input }).at, 1, word);
    }
  });
});
