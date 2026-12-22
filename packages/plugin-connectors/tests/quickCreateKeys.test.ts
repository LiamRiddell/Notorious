/**
 * @module
 * Quick create from the keyboard (#1726, ADR-0428): Alt+Shift and an arrow run
 * `board.block.add_connected`, the command a connection dot's press runs, on that side of the one
 * selected block, its `id` filled from the selection; and no command binds Ctrl+Alt with an
 * arrow, which Windows' graphics drivers take to turn the screen and which AltGr makes on
 * European keyboards.
 */
import { assertEquals, assertThrows } from "@std/assert";
import {
  checkedBindingInput,
  createRegistry,
  KeyBindingError,
  parseChord,
} from "@notorious/commands";
import { CONNECTORS_COMMANDS } from "../commands.ts";

const REGISTRY = createRegistry([CONNECTORS_COMMANDS]);

Deno.test("quick create keys: Alt+Shift and each arrow add the copy on that side", () => {
  const command = REGISTRY.get("board.block.add_connected");
  const keys = (command?.keys ?? []).map((
    binding,
  ) => [binding.keys, binding.input, binding.target]);
  assertEquals(keys, [
    ["Alt+Shift+ArrowUp", { side: "top" }, "id"],
    ["Alt+Shift+ArrowRight", { side: "right" }, "id"],
    ["Alt+Shift+ArrowDown", { side: "bottom" }, "id"],
    ["Alt+Shift+ArrowLeft", { side: "left" }, "id"],
  ]);
  for (const binding of command?.keys ?? []) {
    assertEquals(binding.when, "selection", "a selection key, so the selection names the block");
    // The input the key runs with reads against the command's own schema, id and all.
    command?.input.read(checkedBindingInput(binding), "input");
  }
});

Deno.test("quick create keys: no registered key is Ctrl+Alt with an arrow, nor can be", () => {
  for (const named of REGISTRY.bindings()) {
    const chord = parseChord(named.binding.keys);
    const arrow = chord.key.startsWith("Arrow");
    assertEquals(
      chord.primary && chord.alt && arrow,
      false,
      `${named.command} ${named.binding.keys}`,
    );
  }
  for (const arrow of ["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"]) {
    assertThrows(() => parseChord(`Ctrl+Alt+${arrow}`), KeyBindingError);
  }
});
