/**
 * @module
 * Fit height to content's command (#3281, ADR-0087): `app.note.fit_height` is a view command, since
 * the content's height is measured by the card the window draws, so no agent is offered it (the
 * gateway offers no view command, ADR-0051; an agent sizes a note with `board.block.resize`). Its
 * input names one note by id or none, and refuses anything else.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { createRegistry } from "../module.ts";
import { NOTE_FIT_INPUT } from "../src/noteFitCommands.ts";

const registry = createRegistry();

Deno.test("fit height: is registered once, as a view command no agent is offered", () => {
  const command = registry.get("app.note.fit_height");
  assert(command !== undefined);
  assertEquals(command.kind, "view");
  assertEquals(command.title, "Fit height to content");
  assertEquals(command.effect, "write");
  assertEquals(registry.list().filter((each) => each.name === "app.note.fit_height").length, 1);
});

Deno.test("fit height: reads no id or one note's id", () => {
  assertEquals(NOTE_FIT_INPUT.read({}, "input"), {});
  assertEquals(NOTE_FIT_INPUT.read({ id: "n1" }, "input"), { id: "n1" });
});

Deno.test("fit height: refuses what is no note id, extra fields and prototype names", () => {
  const refused: unknown[] = [
    undefined,
    null,
    [],
    "n1",
    { id: "" },
    { id: "has space" },
    { id: "x".repeat(65) },
    { id: 4 },
    { id: ["n1"] },
    { id: "n1", height: 10 },
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
    ...TEXT_EDGES.filter((text) => !/^[A-Za-z0-9_-]{1,64}$/.test(text)).map((id) => ({ id })),
  ];
  for (const input of refused) {
    assertThrows(
      () => NOTE_FIT_INPUT.read(input, "input"),
      Error,
      undefined,
      JSON.stringify(input),
    );
  }
});
