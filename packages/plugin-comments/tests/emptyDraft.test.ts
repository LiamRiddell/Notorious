import { assertEquals } from "@std/assert";
import { dismissEmptyDraft } from "../src/commentLayer.tsx";

/**
 * A card that holds only the nodes given.
 */
function card(inside: readonly unknown[]) {
  return { current: { contains: (node: EventTarget | null) => inside.includes(node) } };
}

/**
 * A keydown or pointerdown event the page sends, with `fields` on it.
 */
function event(type: string, fields: Record<string, unknown> = {}): Event {
  return Object.assign(new Event(type, { cancelable: true }), { isComposing: false, ...fields });
}

Deno.test("empty draft: Escape takes the pin back wherever the keyboard is (#1861)", () => {
  let dismissed = 0;
  const stop = dismissEmptyDraft(card([]), () => true, () => void dismissed++);
  dispatchEvent(event("keydown", { key: "Escape" }));
  assertEquals(dismissed, 1);
  // Another key, or an input method composing, takes nothing back.
  dispatchEvent(event("keydown", { key: "h" }));
  dispatchEvent(event("keydown", { key: "Escape", isComposing: true }));
  assertEquals(dismissed, 1);
  stop();
  dispatchEvent(event("keydown", { key: "Escape" }));
  assertEquals(dismissed, 1, "stopped listening");
});

Deno.test("empty draft: a press outside the card takes it back, inside or with text it stays", () => {
  let dismissed = 0;
  let empty = true;
  const stop = dismissEmptyDraft(card([]), () => empty, () => void dismissed++);
  dispatchEvent(event("pointerdown"));
  assertEquals(dismissed, 1);
  // A draft with text is kept, as it is kept today (its pin stays a draft).
  empty = false;
  dispatchEvent(event("pointerdown"));
  dispatchEvent(event("keydown", { key: "Escape" }));
  assertEquals(dismissed, 1);
  stop();
});

/**
 * An Escape keydown that reads as pressed in `target`, as the page's capture listener sees it.
 */
function escapeIn(target: EventTarget): Event {
  const pressed = event("keydown", { key: "Escape" });
  Object.defineProperty(pressed, "target", { value: target });
  return pressed;
}

Deno.test("empty draft: Escape in the card gives the keyboard back, in another region it stays there (#1907)", () => {
  let dismissed = 0;
  let returned = 0;
  const chatBox = new EventTarget();
  const cardBox = new EventTarget();
  const stop = dismissEmptyDraft(
    card([cardBox]),
    () => true,
    () => void dismissed++,
    () => void returned++,
  );
  // From the chat box, where F6 moved the keyboard: the draft goes, the keyboard is not moved.
  dispatchEvent(escapeIn(chatBox));
  assertEquals(dismissed, 1);
  assertEquals(returned, 0, "the chat box's Escape is its own");
  // From the card's own box: the draft goes and the keyboard goes back to the board.
  dispatchEvent(escapeIn(cardBox));
  assertEquals(dismissed, 2);
  assertEquals(returned, 1);
  // The window itself (no element holds the keyboard) is outside the card.
  dispatchEvent(event("keydown", { key: "Escape" }));
  assertEquals(returned, 1);
  stop();
});
