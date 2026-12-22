import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import { KEY_PRESS_ATTRIBUTE, markKeyPresses, type PressableElement } from "../module.ts";

/**
 * A key's event, as the browser's KeyboardEvent carries its key and whether it repeats.
 */
class KeyEvent extends Event {
  readonly key: string;
  readonly repeat: boolean;
  constructor(type: string, key: string, repeat = false) {
    super(type);
    this.key = key;
    this.repeat = repeat;
  }
}

/**
 * A control that is its own page: events dispatched on it have it as their target.
 */
class FakeControl extends EventTarget implements PressableElement {
  readonly attributes = new Map<string, string>();
  constructor(private readonly control: boolean) {
    super();
  }
  closest(): PressableElement | null {
    return this.control ? this : null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
}

Deno.test("key press: a held Enter or Space marks the control until the key comes up", () => {
  for (const key of ["Enter", " "]) {
    const page = new FakeControl(true);
    const stop = markKeyPresses(page);
    page.dispatchEvent(new KeyEvent("keydown", key));
    assertEquals(page.attributes.get(KEY_PRESS_ATTRIBUTE), "true");
    page.dispatchEvent(new KeyEvent("keyup", key));
    assert(!page.attributes.has(KEY_PRESS_ATTRIBUTE));
    stop();
  }
});

Deno.test("key press: focus leaving mid press, and stopping, clear the mark", () => {
  const page = new FakeControl(true);
  const stop = markKeyPresses(page);
  page.dispatchEvent(new KeyEvent("keydown", "Enter"));
  page.dispatchEvent(new Event("focusout"));
  assert(!page.attributes.has(KEY_PRESS_ATTRIBUTE));
  page.dispatchEvent(new KeyEvent("keydown", " "));
  stop();
  assert(!page.attributes.has(KEY_PRESS_ATTRIBUTE), "stopping clears a mark left");
  page.dispatchEvent(new KeyEvent("keydown", " "));
  assert(!page.attributes.has(KEY_PRESS_ATTRIBUTE), "a stopped marker marks nothing");
});

Deno.test("key press: boundary: other keys, a repeat and a target that is not a control", () => {
  const page = new FakeControl(true);
  const stop = markKeyPresses(page);
  for (const key of ["a", "Tab", "Escape", "Enter ", ""]) {
    page.dispatchEvent(new KeyEvent("keydown", key));
    assert(!page.attributes.has(KEY_PRESS_ATTRIBUTE), `"${key}" presses nothing`);
  }
  page.dispatchEvent(new KeyEvent("keydown", "Enter", true));
  assert(!page.attributes.has(KEY_PRESS_ATTRIBUTE), "a repeat alone marks nothing");
  stop();
  const plain = new FakeControl(false);
  const stopPlain = markKeyPresses(plain);
  plain.dispatchEvent(new KeyEvent("keydown", "Enter"));
  assertEquals(plain.attributes.size, 0);
  stopPlain();
});

Deno.test("key press: hostile: an event with no key, and inherited names, change nothing", async () => {
  await expectPrototypeUntouched(() => {
    const page = new FakeControl(true);
    const stop = markKeyPresses(page);
    page.dispatchEvent(new Event("keydown"));
    page.dispatchEvent(new KeyEvent("keydown", "__proto__"));
    page.dispatchEvent(new KeyEvent("keydown", "constructor"));
    assertEquals(page.attributes.size, 0);
    stop();
  });
});
