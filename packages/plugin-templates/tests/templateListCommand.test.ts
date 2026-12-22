/**
 * @module
 * `vault.template.list` (the templates a board can place, read by an agent): a vault command that
 * only reads, takes no input and refuses a stray field, names no board, and sits beside the other
 * template commands under the tool name an agent calls. Hostile: fields shaped like prototype
 * words, and input that is no object.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry, InputError, toolName } from "@notorious/commands";
import { TEMPLATES_COMMANDS } from "../commands.ts";

/**
 * The registered command.
 */
function listCommand() {
  const command = createRegistry([TEMPLATES_COMMANDS]).get("vault.template.list");
  assert(command !== undefined, "vault.template.list is registered");
  return command;
}

Deno.test("template list: a read-only vault command an agent calls as vault_template_list", () => {
  const command = listCommand();
  assertEquals(command.kind, "vault");
  assertEquals(command.effect, "read");
  assertEquals(toolName(command.name), "vault_template_list");
  assertEquals(command.input.read({}, "input"), {});
});

Deno.test("template list: it reads like vault.template.read, and no other template command does", () => {
  const registry = createRegistry([TEMPLATES_COMMANDS]);
  const reads = ["vault.template.list", "vault.template.read"];
  for (const name of reads) assertEquals(registry.get(name)?.effect, "read", name);
  for (const name of ["save", "copy", "rename", "remove"]) {
    assertEquals(registry.get(`vault.template.${name}`)?.effect, "write", name);
  }
});

Deno.test("template list: hostile: a stray field or input that is no object is refused by name", () => {
  const command = listCommand();
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(() => command.input.read(Object.fromEntries([[word, 1]]), "input"), InputError);
    }
    for (const input of [null, undefined, "x", 7, [], [{}]]) {
      assertThrows(() => command.input.read(input, "input"), InputError);
    }
    assertThrows(() => command.input.read({ board: "b1" }, "input"), InputError);
  });
});

Deno.test("template commands: no description names a held built-in template (ADR-0564)", () => {
  const registry = createRegistry([TEMPLATES_COMMANDS]);
  for (const name of ["vault.template.copy", "vault.template.list", "vault.template.read"]) {
    const command = registry.get(name);
    assert(command !== undefined, name);
    for (const held of ["builtin-brainstorm", "builtin-retrospective", "builtin-kanban"]) {
      assert(!command.description.includes(held), `${name} names ${held}`);
    }
    assert(!command.description.includes("builtin-"), `${name} names a built-in id`);
  }
});
