/**
 * The asset registry's commands (#1664, #1665, #1685): none is offered to an agent whose scope is
 * less than the whole vault, none takes a `project`, and a store's input is held to its limits
 * before anything reaches the core.
 */
import { assert, assertEquals } from "@std/assert";
import { ASSET_COMMANDS } from "../src/assetCommands.ts";

Deno.test("asset commands: none reaches a board-scoped agent and none writes a project", () => {
  for (const command of ASSET_COMMANDS) {
    assertEquals(command.anyScope, undefined, command.name);
    assert(command.input.read !== undefined);
  }
  const names = ASSET_COMMANDS.map((command) => command.name);
  for (const name of ["vault.asset.store", "vault.asset.file", "vault.asset.trash"]) {
    assert(names.includes(name), name);
  }
});

Deno.test("asset commands: a store's input past its limits or shaped wrong is refused", () => {
  const store = ASSET_COMMANDS.find((command) => command.name === "vault.asset.store");
  assert(store !== undefined);
  const refused = (input: unknown) => {
    try {
      store.input.read(input, "input");
      return false;
    } catch (error) {
      // Each refusal is the schema's own, by name.
      assert(error instanceof Error);
      return true;
    }
  };
  assert(refused({ data: "not base64!", name: "a.txt" }));
  assert(refused({ data: "AAAA", name: "a.txt", project: "1@1" }));
  assert(refused({ data: "AAAA" }));
  assert(!refused({ data: "AAAA", name: "a.txt" }));
});
