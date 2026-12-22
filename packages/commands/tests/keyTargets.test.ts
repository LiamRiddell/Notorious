/**
 * @module
 * A key binding's target (ADR-0428): a selection key may name an input field the one selected
 * block's id fills when it runs, and the registry checks its input with a stand-in id there. A
 * target on a key that is not a selection key, or a target that is not a plain field name (an
 * object's own names among them), is refused.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ArgumentError } from "@notorious/validation/errors";
import { checkedBindingInput, TARGET_STAND_IN } from "../src/keyBindings.ts";

Deno.test("key targets: the target field is filled with the stand-in for the check", () => {
  const binding = {
    keys: "Alt+Shift+ArrowUp",
    when: "selection",
    input: { side: "top" },
    target: "id",
  } as const;
  assertEquals(checkedBindingInput(binding), { side: "top", id: TARGET_STAND_IN });
  assertEquals(checkedBindingInput({ keys: "F9", when: "board", input: { a: 1 } }), { a: 1 });
  assertEquals(checkedBindingInput({ keys: "F9", when: "selection", target: "id" }), {
    id: TARGET_STAND_IN,
  });
});

Deno.test("key targets: a target only on a selection key", () => {
  for (const when of ["board", "canvas", "editing", "always"] as const) {
    assertThrows(() => checkedBindingInput({ keys: "F9", when, target: "id" }), ArgumentError);
  }
});

Deno.test("key targets: a target that is not a plain field name is refused", () => {
  for (
    const target of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "Id", "a.b", "x".repeat(40), "constructor"]
  ) {
    assertThrows(
      () => checkedBindingInput({ keys: "F9", when: "selection", target }),
      ArgumentError,
      undefined,
      JSON.stringify(target.slice(0, 20)),
    );
  }
});
