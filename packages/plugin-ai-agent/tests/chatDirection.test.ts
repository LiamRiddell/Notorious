/**
 * The chat layer follows the page's direction (#3117): the language is written to the page's `dir`
 * after the first draw, so a layer that read it once drew the docked column on the wrong side of
 * the window. `watchDirection` tells the layer when `dir` changes, and `directionOf` reads it
 * now; both are tested with stand-ins for the page, which holds no browser here.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { directionOf, watchDirection } from "../src/chatLayerHooks.ts";

/**
 * A stand-in for the page's observer of attribute changes.
 */
class FakeObserver {
  static made: FakeObserver[] = [];
  observed: { target: unknown; options: unknown } | null = null;
  disconnected = false;
  readonly callback: () => void;
  constructor(callback: () => void) {
    this.callback = callback;
    FakeObserver.made.push(this);
  }
  observe(target: unknown, options: unknown): void {
    this.observed = { target, options };
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

function page(direction: string) {
  return { documentElement: { dir: direction } };
}

Deno.test("direction: a change of dir after the layer drew is heard, and only dir is watched", () => {
  FakeObserver.made = [];
  const root = page("ltr");
  let heard = 0;
  const stop = watchDirection(() => heard++, root, FakeObserver);
  const observer = FakeObserver.made[0];
  assert(observer !== undefined);
  assertEquals(observer.observed?.target, root.documentElement);
  assertEquals(observer.observed?.options, { attributes: true, attributeFilter: ["dir"] });
  root.documentElement.dir = "rtl";
  observer.callback();
  assertEquals(heard, 1);
  assertEquals(directionOf(root), true);
  stop();
  assert(observer.disconnected, "unsubscribing stops watching");
});

Deno.test("direction: no page or no observer is a quiet ltr, never a throw", () => {
  assertEquals(watchDirection(() => {}, null, FakeObserver)(), undefined);
  assertEquals(watchDirection(() => {}, page("rtl"), null)(), undefined);
  assertFalse(directionOf(null));
});

Deno.test("direction: only the exact word rtl is right to left, hostile values are not", () => {
  for (const direction of ["", "RTL", "rtl ", "auto", "ltr", "__proto__", "<script>"]) {
    assertFalse(directionOf(page(direction)), direction);
  }
  assert(directionOf(page("rtl")));
});
