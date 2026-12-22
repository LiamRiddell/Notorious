/**
 * @module
 * The embedded video commands (#182, ADR-0259): `app.embed.activate` and `app.embed.deactivate`
 * are view commands, so they change only the person's own screen and are never offered to an
 * agent (the gateway offers no view command, ADR-0051): an agent cannot make a person's window
 * connect to a video site. The input names one block by id and refuses anything else.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { createRegistry } from "../module.ts";

const registry = createRegistry();

Deno.test("embed commands: both are view commands, so no agent is offered them", () => {
  for (const name of ["app.embed.activate", "app.embed.deactivate"]) {
    const command = registry.get(name);
    assert(command !== undefined, name);
    assertEquals(command.kind, "view");
  }
});

Deno.test("embed commands: Play reads one block id and nothing else", () => {
  const command = registry.get("app.embed.activate");
  assert(command !== undefined);
  assertEquals(command.input.read({ block: "b1" }, "input"), { block: "b1" });
  const refused: unknown[] = [
    undefined,
    null,
    {},
    { block: "" },
    { block: "has space" },
    { block: "x".repeat(65) },
    { block: ["b1"] },
    { block: "b1", href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
    ...TEXT_EDGES.filter((text) => !/^[A-Za-z0-9_-]{1,64}$/.test(text)).map((block) => ({ block })),
  ];
  for (const input of refused) {
    assertThrows(() => command.input.read(input, "input"), Error, undefined, JSON.stringify(input));
  }
});

Deno.test("embed commands: Close player takes no input", () => {
  const command = registry.get("app.embed.deactivate");
  assert(command !== undefined);
  assertEquals(command.input.read({}, "input"), {});
  assertThrows(() => command.input.read({ block: "b1" }, "input"));
});
