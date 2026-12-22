/**
 * One tool name for one command (#1662, ADR-0406 §6): `x.y_z.w` and `x.y.z_w` would both become
 * the MCP tool `x_y_z_w`, so the registry refuses the second by name, in one call or across calls,
 * and a command taken out frees its tool's name.
 */
import { assertEquals, assertThrows } from "@std/assert";
import {
  type Command,
  CommandRegistry,
  KeyBindingError,
  number,
  object,
  optional,
  toolName,
} from "../module.ts";

/**
 * A view command named `name`.
 */
const named = (name: string): Command => ({
  kind: "view",
  name,
  title: "T",
  description: "D",
  effect: "read",
  input: object({ n: optional(number({ min: 0, max: 9 })) }),
});

Deno.test("tool names: two commands that would share a tool are refused by name", () => {
  assertEquals(toolName("x.y_z.w"), toolName("x.y.z_w"));
  assertThrows(
    () => new CommandRegistry().register(named("x.y_z.w"), named("x.y.z_w")),
    KeyBindingError,
    "x.y.z_w becomes the tool x_y_z_w, which x.y_z.w has",
  );
  const registry = new CommandRegistry().register(named("board.table.add_row"));
  assertThrows(() => registry.register(named("board.table_add.row")), KeyBindingError, "has");
  assertThrows(() => registry.register(named("board.table.add.row")), KeyBindingError, "has");
  assertEquals(registry.get("board.table.add.row"), undefined);
});

Deno.test("tool names: a command taken out frees its tool's name", () => {
  const registry = new CommandRegistry().register(named("x.y_z.w"));
  registry.unregister("x.y_z.w");
  registry.register(named("x.y.z_w"));
  assertEquals(registry.get("x.y.z_w")?.name, "x.y.z_w");
});
