/**
 * Following the element a canvas fills (hostSize.ts): a resize of the element resizes the canvas,
 * the renderer's own resize redraws and tells the owner, and aborting stops the watching.
 */
import { assertEquals } from "@std/assert";
import { followSize } from "../src/hostSize.ts";

/**
 * A fake element, and a size observer that watches it and that a test fires by hand.
 */
interface FakeHost {
  readonly name: string;
}

class FakeObserver {
  static made: FakeObserver[] = [];
  disconnected = false;
  observed: FakeHost[] = [];

  constructor(readonly callback: () => void) {
    FakeObserver.made.push(this);
  }

  observe(host: FakeHost): void {
    this.observed.push(host);
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

/**
 * A Pixi application that counts its resizes, each firing the renderer's resize event as Pixi's.
 */
function application() {
  let listener: () => void = () => {};
  return {
    resizes: 0,
    resize() {
      this.resizes++;
      listener();
    },
    renderer: {
      on(_event: "resize", next: () => void) {
        listener = next;
      },
    },
  };
}

Deno.test("host size: an element that changes size resizes the canvas, which redraws and tells the owner", () => {
  FakeObserver.made = [];
  const app = application();
  const host = { name: "board" };
  let redraws = 0;
  let told = 0;
  followSize(
    app,
    host,
    new AbortController().signal,
    { viewport: () => told++ },
    () => redraws++,
    FakeObserver,
  );
  const [observer] = FakeObserver.made;
  assertEquals(observer?.observed, [host]);
  observer?.callback();
  observer?.callback();
  assertEquals([app.resizes, redraws, told], [2, 2, 2]);
});

Deno.test("host size: aborting stops the watching, and with no observer only the window's resize redraws", () => {
  FakeObserver.made = [];
  const controller = new AbortController();
  followSize(application(), { name: "board" }, controller.signal, {}, () => {}, FakeObserver);
  controller.abort();
  assertEquals(FakeObserver.made[0]?.disconnected, true);
  const app = application();
  let redraws = 0;
  followSize(
    app,
    { name: "board" },
    new AbortController().signal,
    {},
    () => redraws++,
    undefined,
  );
  app.resize();
  assertEquals(redraws, 1);
});
