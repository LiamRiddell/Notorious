/**
 * @module
 * Whether a press on a block that links somewhere follows the link (#1253): one click while the
 * board is only viewed, Ctrl+click while it is edited, and never a press that became a drag or a
 * pinch, landed in text being edited or held Shift or Alt.
 */
import { assertEquals } from "@std/assert";
import { linkClickAction, type LinkClickContext } from "../src/linkClick.ts";

/**
 * A still plain click on a linked block of a board being edited, with `changes` made to it.
 */
function context(changes: Partial<LinkClickContext> = {}): LinkClickContext {
  return {
    linked: true,
    viewing: false,
    command: false,
    shift: false,
    alt: false,
    editingText: false,
    press: "click",
    ...changes,
  };
}

Deno.test("link click: while editing a click is the ordinary press, Ctrl+click too (ADR-0417 M3)", () => {
  assertEquals(linkClickAction(context()), "select");
  assertEquals(linkClickAction(context({ command: true })), "select");
});

Deno.test("link click: while viewing or presenting one click follows, Ctrl or not", () => {
  assertEquals(linkClickAction(context({ viewing: true })), "follow");
  assertEquals(linkClickAction(context({ viewing: true, command: true })), "follow");
});

Deno.test("link click: a block with no link is never followed", () => {
  for (const viewing of [true, false]) {
    for (const command of [true, false]) {
      assertEquals(linkClickAction(context({ linked: false, viewing, command })), "select");
    }
  }
});

Deno.test("link click: a press taken from a drag or a pinch follows nothing", () => {
  for (const press of ["drag", "pinch"] as const) {
    assertEquals(linkClickAction(context({ press, viewing: true })), "select", press);
    assertEquals(linkClickAction(context({ press, command: true })), "select", press);
  }
});

Deno.test("link click: a press in text being edited belongs to the editor", () => {
  assertEquals(linkClickAction(context({ editingText: true, viewing: true })), "select");
  assertEquals(linkClickAction(context({ editingText: true, command: true })), "select");
});

Deno.test("link click: Shift adds to the selection and Alt measures, so neither follows", () => {
  for (const key of ["shift", "alt"] as const) {
    assertEquals(linkClickAction(context({ [key]: true, viewing: true })), "select", key);
    assertEquals(linkClickAction(context({ [key]: true, command: true })), "select", key);
  }
});

/**
 * Every context there is: each of the six flags either way, and each kind of press.
 */
function everyContext(): LinkClickContext[] {
  const presses = ["click", "drag", "pinch"] as const;
  const contexts: LinkClickContext[] = [];
  // Counting from 0 to 191 walks the six flags as bits and the press kind as the remainder.
  for (let count = 0; count < 64 * presses.length; count++) {
    const flag = (bit: number) => (count >> bit) % 2 === 1;
    contexts.push({
      linked: flag(0),
      viewing: flag(1),
      command: flag(2),
      shift: flag(3),
      alt: flag(4),
      editingText: flag(5),
      press: presses[Math.floor(count / 64)] ?? "click",
    });
  }
  return contexts;
}

Deno.test("hostile: every combination of the inputs follows only when allowed", () => {
  const all = everyContext();
  assertEquals(all.length, 192);
  for (const each of all) {
    const allowed = each.linked && each.press === "click" && !each.editingText && !each.shift &&
      !each.alt && each.viewing;
    assertEquals(linkClickAction(each), allowed ? "follow" : "select", JSON.stringify(each));
  }
});
