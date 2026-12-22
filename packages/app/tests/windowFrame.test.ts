/**
 * @module
 * The window around the page reads what the title bar reports and what the shell answers by
 * checking each field, never by claiming a shape: a resize edge, the window's state, and the
 * bound function that acts on the window. Hostile values keep the native frame or do nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { TITLE_BAR_BINDING } from "@notorious/ui";
import { closeWindow, NATIVE_FRAME, readFrameState, windowActionFor } from "../src/windowFrame.ts";

Deno.test("window frame: a resize names one of the top edges, or nothing", async () => {
  assertEquals(windowActionFor("begin-resize", { edge: "top" }), "resizeTop");
  assertEquals(windowActionFor("begin-resize", { edge: "top-right" }), "resizeTopRight");
  await expectPrototypeUntouched(() => {
    for (const edge of [...VALUE_EDGES, ...PROTOTYPE_WORDS, "bottom", "TOP", "top "]) {
      assertEquals(windowActionFor("begin-resize", { edge }), undefined, String(typeof edge));
    }
    for (const detail of VALUE_EDGES) {
      assertEquals(windowActionFor("begin-resize", detail), undefined, typeof detail);
    }
    // An edge behind a getter reads as the event's own field always did.
    assertEquals(
      windowActionFor("begin-resize", {
        get edge() {
          return "top-left";
        },
      }),
      "resizeTopLeft",
    );
  });
});

Deno.test("window frame: the shell's state reads field by field, and nothing else changes it", async () => {
  const custom = { chrome: "custom", maximized: true, active: false, frameTop: 8 };
  assertEquals(readFrameState(custom, 2), {
    custom: true,
    maximized: true,
    inactive: true,
    frameTop: 4,
  });
  assertEquals(readFrameState({ ...custom, frameTop: "8" }).frameTop, 8, "a number sent as text");
  assertEquals(readFrameState({ ...custom, frameTop: 64 }).frameTop, 64);
  assertEquals(readFrameState({ ...custom, frameTop: 65 }).frameTop, 0, "past the largest frame");
  await expectPrototypeUntouched(() => {
    // Anything that is not an object keeps the native frame; frame heights and pixel ratios
    // at every edge give a finite frame no taller than Windows draws.
    for (const value of VALUE_EDGES) {
      const read = readFrameState(value);
      if (typeof value !== "object" || value === null) assertEquals(read, NATIVE_FRAME);
    }
    for (const frameTop of NUMERIC_EDGES) {
      const read = readFrameState({ ...custom, frameTop }).frameTop;
      assert(Number.isFinite(read) && read >= 0 && read <= 64, String(frameTop));
    }
    for (const ratio of NUMERIC_EDGES) {
      const read = readFrameState(custom, ratio).frameTop;
      assert(Number.isFinite(read) && read >= 0, String(ratio));
    }
    for (const word of PROTOTYPE_WORDS) {
      const smuggled = JSON.parse(`{"${word}": {"chrome": "custom", "maximized": true}}`);
      assertEquals(readFrameState(smuggled), NATIVE_FRAME, word);
    }
  });
});

Deno.test("window frame: closing asks the bound function, and does nothing without one", async () => {
  const asked: unknown[] = [];
  const hadBindings = Reflect.has(globalThis, "bindings");
  const before: unknown = Reflect.get(globalThis, "bindings");
  try {
    Reflect.set(globalThis, "bindings", {
      [TITLE_BAR_BINDING]: (action: unknown) => asked.push(action),
    });
    closeWindow();
    assertEquals(asked, ["close"]);
    // deno desktop's bindings is a proxy whose typeof is "function"; closing still reaches it.
    Reflect.set(
      globalThis,
      "bindings",
      new Proxy(function bindings() {}, {
        get: (_target, name) =>
          name === TITLE_BAR_BINDING ? (action: unknown) => asked.push(action) : undefined,
      }),
    );
    closeWindow();
    assertEquals(asked, ["close", "close"]);
    asked.length = 1;
    // A binding that throws, rejects or is not a function never escapes to the page.
    for (
      const bound of [
        () => {
          throw new Error("gone");
        },
        () => Promise.reject(new Error("gone")),
        "close",
        null,
      ]
    ) {
      Reflect.set(globalThis, "bindings", { [TITLE_BAR_BINDING]: bound });
      // What a failing binding threw goes to the page's watchdog, and nothing escapes.
      const heard = await reported(() => expectPrototypeUntouched(() => closeWindow()));
      assertEquals(heard.length, typeof bound === "function" ? 1 : 0, String(bound));
    }
    for (
      const bindings of [...VALUE_EDGES, JSON.parse(`{"__proto__": {"${TITLE_BAR_BINDING}": 1}}`)]
    ) {
      Reflect.set(globalThis, "bindings", bindings);
      closeWindow();
    }
    assertEquals(asked, ["close"]);
  } finally {
    if (hadBindings) Reflect.set(globalThis, "bindings", before);
    else Reflect.deleteProperty(globalThis, "bindings");
  }
});

/**
 * What `run` handed to the platform's `reportError`, which the page's watchdog hears: each
 * report is caught here, so none ends the test as an uncaught error.
 */
async function reported(run: () => unknown): Promise<unknown[]> {
  const heard: unknown[] = [];
  const listener = (event: Event) => {
    event.preventDefault();
    heard.push(event instanceof ErrorEvent ? event.error : event);
  };
  globalThis.addEventListener("error", listener);
  try {
    await run();
    // A report from a promise handler arrives a moment later.
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    globalThis.removeEventListener("error", listener);
  }
  return heard;
}
