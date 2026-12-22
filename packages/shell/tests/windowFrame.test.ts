import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  cssColorToHex,
  handleWindowAction,
  parseWindowAction,
  ShellError,
  WINDOW_ACTIONS,
  type WindowFrame,
} from "../module.ts";

/**
 * A frame that records what it is asked to do.
 */
function fakeFrame(maximized = false): WindowFrame & { calls: string[] } {
  const calls: string[] = [];
  let isMax = maximized;
  return {
    calls,
    minimize: () => void calls.push("minimize"),
    toggleMaximize: () => {
      calls.push("toggleMaximize");
      isMax = !isMax;
      return isMax;
    },
    isMaximized: () => isMax,
    startDrag: () => void calls.push("startDrag"),
    refit: () => void calls.push("refit"),
    startResize: (edge) => void calls.push(`resize ${edge}`),
    showSystemMenu: () => void calls.push("systemMenu"),
    isActive: () => false,
    flash: () => void calls.push("flash"),
    bringForward: () => void calls.push("forward"),
    frameTop: () => 7,
    setAppearance: (appearance) => void calls.push(`setDark ${appearance.dark} ${appearance.edge}`),
  };
}

const handlers = (closed: string[] = [], dark = true) => ({
  quit: () => void closed.push("quit"),
  close: () => void closed.push("close"),
  appearance: () => Promise.resolve({ dark, edge: null }),
});

Deno.test("parseWindowAction accepts every action by its exact name", () => {
  for (const action of WINDOW_ACTIONS) assertEquals(parseWindowAction(action), action);
});

Deno.test("parseWindowAction refuses prototype names, look-alikes, script and other types", () => {
  const hostile = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    ...VALUE_EDGES,
    "Minimize",
    "minimize ",
    "mіnimise",
    "close\u0000",
    "minimze",
    { toString: () => "close" },
  ];
  for (const value of hostile) {
    assertThrows(
      () => parseWindowAction(value),
      ShellError,
      undefined,
      typeof value === "string" ? value.slice(0, 20) : typeof value,
    );
  }
});

Deno.test("handleWindowAction carries out each action on the frame and reports the state", async () => {
  const frame = fakeFrame();
  const closed: string[] = [];
  // The fake frame reports itself inactive, so an answer of active: true shows the action
  // answered directly instead of asking the frame.
  assertEquals(await handleWindowAction("minimize", frame, handlers(closed)), {
    chrome: "custom",
    maximized: false,
    active: false,
    frameTop: 7,
  });
  assertEquals(await handleWindowAction("toggleMaximize", frame, handlers(closed)), {
    chrome: "custom",
    maximized: true,
    active: true,
    frameTop: 7,
  });
  assertEquals((await handleWindowAction("state", frame, handlers(closed))).maximized, true);
  await handleWindowAction("startDrag", frame, handlers(closed));
  await handleWindowAction("systemMenu", frame, handlers(closed));
  assertEquals((await handleWindowAction("theme", frame, handlers(closed, false))).active, false);
  await handleWindowAction("close", frame, handlers(closed));
  assertEquals(frame.calls, [
    "minimize",
    "toggleMaximize",
    "startDrag",
    "systemMenu",
    "setDark false null",
  ]);
  assertEquals(closed, ["close"]);
});

Deno.test("handleWindowAction answers native, and does nothing, before the frame exists", async () => {
  const closed: string[] = [];
  for (const action of WINDOW_ACTIONS) {
    assertEquals(await handleWindowAction(action, null, handlers(closed)), {
      chrome: "native",
      maximized: false,
      active: true,
      frameTop: 0,
    });
  }
  // The native frame has its own close button; quitting is the app's, so it still quits.
  assertEquals(closed, ["quit"], "only quit acts before the frame exists");
});

Deno.test("handleWindowAction refuses an unknown action before touching the frame", async () => {
  const frame = fakeFrame();
  for (const value of ["__proto__", "constructor", "eval", "x".repeat(10_000), 1, null]) {
    await assertRejects(() => handleWindowAction(value, frame, handlers()), ShellError);
  }
  assertEquals(frame.calls, []);
});

Deno.test("handleWindowAction treats a page that cannot say its theme as light", async () => {
  const frame = fakeFrame();
  await handleWindowAction("theme", frame, {
    close: () => {},
    quit: () => {},
    appearance: () => Promise.resolve({ dark: false, edge: "#ff0000" }),
  });
  assertEquals(frame.calls, ["setDark false #ff0000"]);
});

Deno.test("cssColorToHex reads the colors a browser reports for computed styles", () => {
  assertEquals(cssColorToHex("rgb(255, 0, 0)"), "#ff0000");
  assertEquals(cssColorToHex("rgba(10, 10, 11, 1)"), "#0a0a0b");
  assertEquals(cssColorToHex("rgb(238 237 235)"), "#eeedeb");
  assertEquals(cssColorToHex("rgb(1 2 3 / 50%)"), "#010203");
  assertEquals(cssColorToHex("  rgb(0, 0, 0)  "), "#000000");
});

Deno.test("cssColorToHex answers null for transparent, malformed and hostile values", () => {
  // Shared hostile inputs first, then fully transparent colors, other color forms and
  // out-of-range or injected rgb() values.
  for (
    const value of [
      ...TEXT_EDGES,
      ...VALUE_EDGES,
      ...PROTOTYPE_WORDS,
      "rgba(0, 0, 0, 0)",
      "rgb(0 0 0 / 0%)",
      "transparent",
      "red",
      "#ff0000",
      "rgb(256, 0, 0)",
      "rgb(-1, 0, 0)",
      "rgb(1, 2)",
      "rgb(1, 2, 3, 4, 5)",
      "rgb(1, 2, 3)); background: url(x)",
      "rgb(" + "9".repeat(80) + ", 0, 0)",
    ]
  ) {
    assertEquals(
      cssColorToHex(value),
      null,
      typeof value === "string" ? value.slice(0, 20) : typeof value,
    );
  }
});

Deno.test("handleWindowAction resizes from the edge or corner each resize action names", async () => {
  const frame = fakeFrame();
  for (
    const action of [
      "resizeTop",
      "resizeBottom",
      "resizeLeft",
      "resizeRight",
      "resizeTopLeft",
      "resizeTopRight",
      "resizeBottomLeft",
      "resizeBottomRight",
    ]
  ) {
    await handleWindowAction(action, frame, handlers());
  }
  assertEquals(frame.calls, [
    "resize top",
    "resize bottom",
    "resize left",
    "resize right",
    "resize topLeft",
    "resize topRight",
    "resize bottomLeft",
    "resize bottomRight",
  ]);
  // Near misses of a resize name are refused, not matched loosely.
  for (const value of ["resize", "resizeMiddle", "resizetop", "resize_top"]) {
    await assertRejects(() => handleWindowAction(value, frame, handlers()), ShellError);
  }
});
