/**
 * @module
 * `vault.brand.color.list` (the vault's brand colors, read by an agent): a vault command that only
 * reads, takes no input and refuses a stray field, and sits beside the commands that change the
 * colors under the tool name an agent calls. Hostile: fields shaped like prototype words, and
 * input that is no object.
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
  const command = createRegistry([TEMPLATES_COMMANDS]).get("vault.brand.color.list");
  assert(command !== undefined, "vault.brand.color.list is registered");
  return command;
}

Deno.test("brand color list: a read-only vault command an agent calls as vault_brand_color_list", () => {
  const command = listCommand();
  assertEquals(command.kind, "vault");
  assertEquals(command.effect, "read");
  assertEquals(toolName(command.name), "vault_brand_color_list");
  assertEquals(command.input.read({}, "input"), {});
});

Deno.test("brand color list: every command that changes the colors still writes", () => {
  const registry = createRegistry([TEMPLATES_COMMANDS]);
  for (const name of ["add", "rename", "remove", "reorder"]) {
    assertEquals(registry.get(`vault.brand.color.${name}`)?.effect, "write", name);
  }
});

Deno.test("brand color list: hostile: a stray field or input that is no object is refused by name", () => {
  const command = listCommand();
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(() => command.input.read(Object.fromEntries([[word, 1]]), "input"), InputError);
    }
    for (const input of [null, undefined, "x", 7, [], [{}]]) {
      assertThrows(() => command.input.read(input, "input"), InputError);
    }
    assertThrows(() => command.input.read({ id: "ink" }, "input"), InputError);
  });
});
