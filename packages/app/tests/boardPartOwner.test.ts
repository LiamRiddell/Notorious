/**
 * @module
 * Who holds the board's end strip (boardPartOwner.ts, boardEndStrip.ts): each part's requests carry
 * its plugin as owner, another owner is refused while the strip is held, and the strip is given
 * back when its part closes or its plugin is turned off. Hostile: an owner named like a prototype
 * property, a host with no strip, a part that throws as it closes.
 */
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { BoardEndStrip, type EndStripScene } from "../src/boardEndStrip.ts";
import { ownedHost, releasingPart } from "../src/plugins/boardPartOwner.ts";
import type { BoardPart, BoardPartHost } from "../src/plugins/pagePlugin.ts";
import { MAX_DOCK_WIDTH, useWindowDockStore } from "../src/windowDock.ts";

/**
 * A scene that answers what the strip reads of one.
 */
function scene(): EndStripScene & { readonly chat: { highlight(): boolean; gliding: boolean } } {
  return {
    camera: { x: 0, y: 0, zoom: 1 },
    viewport: { width: 1000, height: 600 },
    glideTo: () => {},
    setCamera: () => {},
    placeOf: () => undefined,
    blocksMeeting: () => [],
    chat: { highlight: () => true, gliding: false },
  };
}

/**
 * Whether a stand-in answers what a part host does, so it can take its place.
 */
function isHost(value: object): value is BoardPartHost {
  return Reflect.has(value, "reserveEnd");
}

Deno.test("part owner: requests carry the plugin that asks, whatever options say", () => {
  const seen: unknown[] = [];
  const base = {
    reserveEnd: (width: number, options?: unknown) => (seen.push([width, options]), true),
    releaseEnd: (options?: unknown) => (seen.push(options), true),
  };
  if (!isHost(base)) throw new Error("the stand-in host answers");
  const host = ownedHost(base, "__proto__");
  host.reserveEnd?.(300, { animate: false, owner: "someone else" });
  host.releaseEnd?.();
  assertEquals(seen, [[300, { animate: false, owner: "__proto__" }], { owner: "__proto__" }]);
});

Deno.test("part owner: a host with no strip is left as it is", () => {
  assertEquals(Object.keys(ownedHost({}, "x")), []);
});

Deno.test("part owner: one owner holds the strip, another is refused, and it gives back", async () => {
  useWindowDockStore.setState({ reservations: new Map(), room: MAX_DOCK_WIDTH });
  // The page's root, which the strip reads for the language's direction.
  const had = Object.hasOwn(globalThis, "document");
  const saved = Reflect.get(globalThis, "document");
  Reflect.set(globalThis, "document", { documentElement: { dir: "ltr" } });
  try {
    const end = new BoardEndStrip({ scene: () => scene(), selection: () => [], host: () => null });
    const first = ownedHost(end.host(), "chat");
    const second = ownedHost(end.host(), "other");
    assert(first.reserveEnd?.(300, { animate: false }));
    assertFalse(second.reserveEnd?.(200, { animate: false }));
    assertFalse(second.releaseEnd?.({ animate: false }));
    assert(first.releaseEnd?.({ animate: false }));
    assert(second.reserveEnd?.(200, { animate: false }));
    // The strip waits a moment for the renderer's resize, which no scene here sends.
    await new Promise((resolve) => setTimeout(resolve, 600));
    end.close();
  } finally {
    if (had) Reflect.set(globalThis, "document", saved);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

Deno.test("part owner: a part that closes or is turned off gives its strip back, and a throwing close still does", () => {
  // The host records every release it is asked for, and the part every call it hears.
  const released: unknown[] = [];
  const host = {
    reserveEnd: () => true,
    releaseEnd: (options?: unknown) => (released.push(options), true),
  };
  if (!isHost(host)) throw new Error("the stand-in host answers");
  const closed: string[] = [];
  const part: BoardPart = {
    close: () => void closed.push("close"),
    off: () => void closed.push("off"),
  };
  const wrapped = releasingPart(part, host, "chat");
  wrapped.off?.();
  wrapped.close();
  assertEquals(closed, ["off", "close"]);
  assertEquals(released, [{ owner: "chat", animate: false }, { owner: "chat", animate: false }]);
  const throwing = releasingPart(
    {
      close: () => {
        throw new Error("close broke");
      },
    },
    host,
    "chat",
  );
  assertThrows(() => throwing.close());
  assertEquals(released.length, 3);
});

Deno.test("part owner: a plugin whose off throws still gives its strip back", () => {
  const released: unknown[] = [];
  const host = { releaseEnd: (options?: unknown) => (released.push(options), true) };
  const part: BoardPart = {
    close: () => {},
    off: () => {
      throw new Error("off broke");
    },
  };
  const wrapped = releasingPart(part, host, "chat");
  assertThrows(() => wrapped.off?.());
  assertEquals(released, [{ owner: "chat", animate: false }]);
});

Deno.test("part owner: an owner the window granted nothing holds nothing, and a closed board refuses", async () => {
  // No room at all: the request is accepted, the window grants none, nobody holds the strip.
  useWindowDockStore.setState({ reservations: new Map(), room: 0 });
  const had = Object.hasOwn(globalThis, "document");
  const saved = Reflect.get(globalThis, "document");
  Reflect.set(globalThis, "document", { documentElement: { dir: "ltr" } });
  try {
    const end = new BoardEndStrip({ scene: () => scene(), selection: () => [], host: () => null });
    const first = ownedHost(end.host(), "chat");
    const second = ownedHost(end.host(), "other");
    assert(first.reserveEnd?.(300, { animate: false }));
    await new Promise((resolve) => setTimeout(resolve, 600));
    useWindowDockStore.setState({ reservations: new Map(), room: MAX_DOCK_WIDTH });
    assert(second.reserveEnd?.(200, { animate: false }), "another plugin is not kept out");
    await new Promise((resolve) => setTimeout(resolve, 600));
    end.close();
    assertFalse(second.reserveEnd?.(200), "a closed board refuses");
    assertFalse(second.releaseEnd?.(), "and makes no strip for a release");
  } finally {
    if (had) Reflect.set(globalThis, "document", saved);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

Deno.test("part owner: a part that is a class with private fields works through the proxy, with one identity per method (the packaged smoke's crash)", () => {
  const released: unknown[] = [];
  const host = { releaseEnd: (options?: unknown) => (released.push(options), true) };
  // Comments, presence and the other plugins' parts are classes; their private fields refuse a
  // method called with the proxy as `this`.
  class ClassPart implements BoardPart {
    #opened = 0;
    #closed = false;
    get closed(): boolean {
      return this.#closed;
    }
    open(): number {
      this.#opened += 1;
      return this.#opened;
    }
    close(): void {
      this.#closed = true;
    }
  }
  const part = new ClassPart();
  const wrapped = releasingPart(part, host, "chat");
  assert(Reflect.get(wrapped, "open") === Reflect.get(wrapped, "open"), "one identity per method");
  assertEquals(Reflect.apply(Reflect.get(wrapped, "open"), wrapped, []), 1);
  assertEquals(Reflect.apply(Reflect.get(wrapped, "open"), wrapped, []), 2);
  assertFalse(part.closed);
  wrapped.close();
  assert(part.closed);
  assertEquals(released, [{ owner: "chat", animate: false }]);
  // A name that is a prototype property is the part's own, never the proxy's.
  assertEquals(Reflect.get(wrapped, "constructor"), ClassPart);
});
