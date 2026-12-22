/**
 * @module
 * The board's parts that hold the whole screen (ADR-0396): a key goes first to a part that holds
 * it and none reaches the board's own shortcuts, a link goes first to a part that takes it, and a
 * part that throws is handed to the watchdog while the board goes on as if it held nothing. The
 * dispatcher offers every press to the screen first, before focus or the board's keys.
 */
import { assert, assertEquals } from "@std/assert";
import type { PluginId } from "@notorious/plugins";
import type { BoardPart } from "../src/plugins/pagePlugin.ts";
import { partsFollow, partsScreenKey } from "../src/plugins/boardPartScreen.ts";
import { dispatchKey, type ShortcutHost } from "../src/keyboard/shortcutDispatcher.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { keyBoard, keyPress } from "./keyboardHelpers.ts";

/**
 * A part that holds the screen while `holding` says so, answering `answer`.
 */
function holder(holding: () => boolean, answer: "handled" | "ignored"): BoardPart {
  return {
    screenKey: () => holding() ? answer : null,
    follows: (board) => holding() && board === "here",
    close: () => {},
  };
}

/**
 * A part whose every answer throws.
 */
const THROWING: BoardPart = {
  screenKey: () => {
    throw new RangeError("a part's own failure");
  },
  follows: () => {
    throw new RangeError("a part's own failure");
  },
  close: () => {},
};

/**
 * Runs `use` with the page's watchdog stood in for, answering what it was handed.
 */
function watched(use: () => void): unknown[] {
  const handed: unknown[] = [];
  const kept = globalThis.reportError;
  globalThis.reportError = (error: unknown) => void handed.push(error);
  try {
    use();
  } finally {
    globalThis.reportError = kept;
  }
  return handed;
}

Deno.test("screen keys: a part that holds the screen answers first, and none holding answers null", () => {
  let holding = false;
  const parts = new Map<PluginId, BoardPart>([["presentations", holder(() => holding, "handled")]]);
  assertEquals(partsScreenKey(parts, keyPress("f")), null);
  holding = true;
  assertEquals(partsScreenKey(parts, keyPress("f")), "handled");
  assertEquals(partsScreenKey(new Map(), keyPress("f")), null);
});

Deno.test("screen keys: a part that throws is handed to the watchdog and holds nothing", () => {
  const parts = new Map<PluginId, BoardPart>([
    ["timers", THROWING],
    ["presentations", holder(() => true, "ignored")],
  ]);
  const handed = watched(() => assertEquals(partsScreenKey(parts, keyPress("x")), "ignored"));
  assertEquals(handed.length, 1);
  const alone = new Map<PluginId, BoardPart>([["timers", THROWING]]);
  assertEquals(watched(() => assertEquals(partsFollow(alone, "here", ["b1"]), false)).length, 1);
});

Deno.test("links: a part that takes a link stops the board's jump", () => {
  const parts = new Map<PluginId, BoardPart>([["presentations", holder(() => true, "handled")]]);
  assertEquals(partsFollow(parts, "here", ["f1"]), true);
  assertEquals(partsFollow(parts, "elsewhere", ["f1"]), false);
  assertEquals(partsFollow(new Map(), "here", ["f1"]), false);
});

Deno.test("dispatch: a press the screen holds never reaches the board's own keys", () => {
  const ran: string[] = [];
  const host = (held: "handled" | "ignored" | null): ShortcutHost => ({
    map: APP_KEY_MAP,
    platform: "windows",
    context: () => ({
      scope: "canvas",
      busy: false,
      nudging: false,
      singleKeys: true,
      canTypeInto: () => false,
      available: () => true,
    }),
    run: (action) => void ran.push(action.kind === "type" ? "type" : action.command),
    screenKey: () => held,
  });
  assertEquals(dispatchKey(keyPress("f"), null, host("handled")), "handled");
  assertEquals(dispatchKey(keyPress("z", { ctrlKey: true }), null, host("ignored")), "ignored");
  assertEquals(ran, [], "the board's own F and Ctrl+Z never ran");
  // With nothing holding the screen, Ctrl+A is the board's own: it selects everything.
  const board = keyBoard({});
  assertEquals(board.press("a", { ctrlKey: true }), "handled");
  assert(board.log.length > 0, "Ctrl+A selects outside a presentation");
});
