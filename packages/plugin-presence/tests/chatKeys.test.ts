import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { chatRegionCommand } from "../src/chatBox.tsx";

const NONE = { ctrlKey: false, altKey: false, metaKey: false, shiftKey: false };

Deno.test("chat box: F6 goes to the next region and Shift+F6 to the one before, from the box", () => {
  assertEquals(chatRegionCommand({ key: "F6", ...NONE }), "app.region.next");
  assertEquals(chatRegionCommand({ key: "F6", ...NONE, shiftKey: true }), "app.region.previous");
});

Deno.test("chat box: every other key is the message's, and F6 with Ctrl, Alt or Cmd is nobody's", () => {
  for (
    const key of ["a", "/", " ", "Enter", "Escape", "Tab", "ArrowLeft", "Backspace", "F5", "F7"]
  ) {
    assertEquals(chatRegionCommand({ key, ...NONE }), null, key);
  }
  for (const held of ["ctrlKey", "altKey", "metaKey"] as const) {
    assertEquals(chatRegionCommand({ key: "F6", ...NONE, [held]: true }), null, held);
  }
});

Deno.test("chat box: look-alike and hostile key names are only keys, and none is F6", () => {
  for (const key of ["f6", "F 6", "F6 ", "Ｆ６", "", ...PROTOTYPE_WORDS]) {
    assertEquals(chatRegionCommand({ key, ...NONE }), null, key);
  }
});
