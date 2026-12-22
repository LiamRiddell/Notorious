/**
 * @module
 * Leaving out CodeMirror's height lock for a field that grows with its text (heightLock.ts,
 * #1502): writes to the content element's height do nothing, every other write goes through, and
 * a style that refuses the property is left as it was. The page's own style object has the same
 * shape as the stand-ins here: `height` is a property that writes the element's style attribute.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { leaveOutHeightLock } from "../src/blocks/shared/heightLock.ts";

/**
 * A style that counts the writes that would reach an element's `style` attribute.
 */
class CountingStyle {
  writes = 0;
  tabSize = "4";
  #height = "";
  get height(): string {
    return this.#height;
  }
  set height(value: string) {
    this.writes++;
    this.#height = value;
  }
}

Deno.test("height lock: writes to the height reach nothing once it is left out", () => {
  const style = new CountingStyle();
  style.height = "9600px";
  style.height = "";
  assertEquals(style.writes, 2, "before: CodeMirror's lock writes the attribute twice an update");
  assert(leaveOutHeightLock(style));
  for (let update = 0; update < 1_000; update++) {
    style.height = `${9_600 + update}px`;
    style.height = "";
  }
  assertEquals(style.writes, 2, "after: no write reaches the attribute");
  assertEquals(style.height, "", "a read answers the empty string, as an unlocked element does");
});

Deno.test("height lock: other writes to the style go through as they did", () => {
  const style = new CountingStyle();
  leaveOutHeightLock(style);
  style.tabSize = "8";
  assertEquals(style.tabSize, "8");
  assertEquals(style.writes, 0);
  // Leaving it out twice is the same as once.
  assert(leaveOutHeightLock(style));
  style.height = "5px";
  assertEquals(style.writes, 0);
});

Deno.test("height lock: a style that refuses the property keeps its lock, with no error", () => {
  const frozen = Object.freeze({ height: "" });
  assertEquals(leaveOutHeightLock(frozen), false);
  assertEquals(frozen.height, "");
  // A property that cannot be configured refuses; the lock stays and nothing is thrown.
  assertEquals(leaveOutHeightLock(Object.seal({ height: "" })), false);
  const fixed = Object.defineProperty({ height: "" }, "height", {
    value: "",
    writable: true,
    configurable: false,
  });
  assertEquals(leaveOutHeightLock(fixed), false);
});

Deno.test("height lock: leaving it out changes this style alone, never a prototype", async () => {
  await expectPrototypeUntouched(() => {
    const style = new CountingStyle();
    leaveOutHeightLock(style);
    for (const word of PROTOTYPE_WORDS) Reflect.set(style, word, "x");
    assertEquals(Object.hasOwn(CountingStyle.prototype, "height"), true);
    assertEquals(Object.hasOwn(Object.prototype, "height"), false);
    assertEquals(new CountingStyle().height, "");
    const other = new CountingStyle();
    other.height = "5px";
    assertEquals(other.height, "5px", "another style keeps its own height");
  });
});
