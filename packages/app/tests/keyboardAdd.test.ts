/**
 * @module
 * Tests for making a block from the keyboard (../src/keyboardAdd.ts, #1891): only a kind's armed
 * add tool with nothing selected makes one; Select, the hand, a hostile tool name or a selection
 * makes none.
 */
import "#every-plugin-model";
import "#sticky-page";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { addFromKeyboard, armedKind, keyboardAdds } from "../src/keyboardAdd.ts";

/**
 * A port with the tool and selection given, recording what it adds and says.
 */
function port(tool: string, selection: readonly string[] = [], lines: readonly string[] = []) {
  const log: string[] = [];
  return {
    log,
    tool,
    selection,
    connectorSelection: lines,
    addBlock: (kind: string) => void log.push(`add ${kind}`),
    say: (message: string) => void log.push(`say ${message}`),
  };
}

Deno.test("keyboard add: the armed sticky tool places a sticky and says so", () => {
  const armed = port("sticky");
  assertEquals(armedKind("sticky"), "sticky");
  assertEquals(addFromKeyboard(armed), true);
  assertEquals(armed.log, ["add sticky", "say Sticky note added"]);
});

Deno.test("keyboard add: no add tool, a selection or a selected line makes nothing", () => {
  for (
    const each of [port("select"), port("hand"), port("sticky", ["s1"]), port("sticky", [], ["c1"])]
  ) {
    assertEquals(keyboardAdds(each), false, each.tool);
    assertEquals(addFromKeyboard(each), false, each.tool);
    assertEquals(each.log, [], each.tool);
  }
});

Deno.test("keyboard add: hostile: a prototype name or odd text as the tool is no kind", () => {
  for (const tool of [...PROTOTYPE_WORDS, "", "Sticky", "stіcky", "sticky ".repeat(1_000)]) {
    assertEquals(armedKind(tool), undefined, tool.slice(0, 20));
    assertEquals(addFromKeyboard(port(tool)), false);
  }
});
