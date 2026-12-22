/**
 * @module
 * The keys that make a list while text is edited (#1740, K4): Ctrl+Shift+8 bullets, Ctrl+Shift+7
 * numbers and Ctrl+Shift+9 a checklist, with the reference whiteboard's Ctrl+Alt+4 to 6 beside
 * them, each reading, each input one `app.text.list` takes, and no two on one chord in the editing
 * scope.
 */
import { assert, assertEquals } from "@std/assert";
import { TEXT_LIST_INPUT, TEXT_LIST_KEYS } from "../src/textListInputs.ts";

Deno.test("text list keys: the checklist has Ctrl+Shift+9 as bullets and numbers have 8 and 7", () => {
  const byKeys = new Map(TEXT_LIST_KEYS.map((binding) => [binding.keys, binding]));
  assertEquals(byKeys.get("Ctrl+Shift+8")?.input, { list: "bullet" });
  assertEquals(byKeys.get("Ctrl+Shift+7")?.input, { list: "ordered" });
  assertEquals(byKeys.get("Ctrl+Shift+9")?.input, { list: "check" });
  assertEquals(byKeys.get("Ctrl+Alt+6")?.input, { list: "check" });
});

Deno.test("text list keys: every key reads, in the editing scope, once, with an input the command takes", () => {
  const seen = new Set<string>();
  for (const binding of TEXT_LIST_KEYS) {
    assertEquals(binding.when, "editing");
    assert(!seen.has(binding.keys), `${binding.keys} is bound once`);
    seen.add(binding.keys);
    // The input is one the command reads, never a list that is not one of its three.
    assertEquals(TEXT_LIST_INPUT.read(binding.input, "input"), binding.input);
  }
});
