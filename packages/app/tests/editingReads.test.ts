/**
 * @module
 * An edit reads the page's presses and its own field order by checking, never by claiming a
 * shape: which fields Enter and Backspace move through, and which presses end an edit, for
 * ordinary, boundary and hostile input.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { pressLeaves } from "../src/editing/editController/editController.ts";
import { fieldsToward } from "../src/editing/sessionLink.ts";

Deno.test("field order: Enter and Backspace move to the fields past this one, nearest first", () => {
  assertEquals(fieldsToward("title", "next"), ["text"]);
  assertEquals(fieldsToward("text", "next"), []);
  assertEquals(fieldsToward("text", "previous"), ["title"]);
  assertEquals(fieldsToward("title", "previous"), []);
});

Deno.test("field order: hostile: a field the order does not hold moves forward to every field", async () => {
  await expectPrototypeUntouched(() => {
    const odd = [...PROTOTYPE_WORDS, ...VALUE_EDGES, "", "Title", "title\u200b"];
    for (const field of odd.filter((value) => value !== "title" && value !== "text")) {
      // A field from outside the types, as a stale edit or a hostile caller could hand over.
      assertEquals(Reflect.apply(fieldsToward, undefined, [field, "next"]), ["title", "text"]);
      assertEquals(Reflect.apply(fieldsToward, undefined, [field, "previous"]), []);
    }
  });
});

/**
 * A press whose fields are `fields`, as a test, a pen or an older webview sends it.
 */
function press(fields: object): Event {
  return Object.assign(new Event("pointerdown", { cancelable: true }), fields);
}

Deno.test("presses: hostile: only the middle and right buttons keep an edit open", async () => {
  await expectPrototypeUntouched(() => {
    for (const button of VALUE_EDGES) {
      const leaves = pressLeaves(press({ button }));
      assertEquals(leaves, button !== 1 && button !== 2, typeof button);
    }
    for (const word of PROTOTYPE_WORDS) {
      assert(pressLeaves(press(JSON.parse(`{"${word}": {"button": 1}}`))), word);
    }
    // A button behind a getter reads as the browser's own does, and one inherited too.
    assertFalse(pressLeaves(press({
      get button() {
        return 2;
      },
    })));
    assertFalse(
      pressLeaves(
        Object.setPrototypeOf(
          new Event("pointerdown"),
          Object.create(Event.prototype, { button: { value: 1 } }),
        ),
      ),
    );
  });
});
