/**
 * @module
 * `app.notices.read` (Settings, About, Open source licenses, #1201): an app command that only
 * reads, takes no input and refuses a stray field. App commands are the person's, so no agent is
 * offered it. Hostile: fields shaped like prototype words, and input that is no object.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry, InputError } from "../module.ts";

/**
 * The registered command.
 */
function noticesCommand() {
  const command = createRegistry().get("app.notices.read");
  assert(command !== undefined, "app.notices.read is registered");
  return command;
}

Deno.test("notices read: a read-only app command titled as Settings shows it", () => {
  const command = noticesCommand();
  assertEquals(command.kind, "app");
  assertEquals(command.effect, "read");
  assertEquals(command.title, "Open source licenses");
  assertEquals(command.input.read({}, "input"), {});
});

Deno.test("notices read: hostile: a stray field or input that is no object is refused", () => {
  const command = noticesCommand();
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(() => command.input.read(Object.fromEntries([[word, 1]]), "input"), InputError);
    }
    for (const input of [null, undefined, "x", 7, [], [{}]]) {
      assertThrows(() => command.input.read(input, "input"), InputError);
    }
    assertThrows(() => command.input.read({ path: "C:/Windows/win.ini" }, "input"), InputError);
  });
});
