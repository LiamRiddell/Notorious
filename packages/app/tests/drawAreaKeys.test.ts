/**
 * @module
 * While the person draws an area for the export (#1735) the board behind the dim is out of reach:
 * the app's key router ignores every shortcut (undo, Delete, a tool's letter, zoom, Select all),
 * so nothing is edited unseen, and an undo in the middle of a drag leaves the area as drawn. When
 * the session ends the keys work again. A failing board store never leaves the chrome hidden.
 */
import "#every-plugin-model";
import "#sticky-page";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import {
  abandonDrawArea,
  beginDrawArea,
  drawingArea,
  setDrawnArea,
  useDrawAreaStore,
} from "../src/drawAreaSession.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { keyBoard } from "./keyboardHelpers.ts";
import { reported } from "./reportsHeard.ts";
import { keptArea } from "../src/exportDraw.ts";

const AREA = { x: 100, y: 100, w: 300, h: 200 };

/**
 * Every key press the board answers with something: undo, redo, Delete, a tool letter, a zoom key,
 * Select all.
 */
const PRESSES: readonly (readonly [string, object])[] = [
  ["z", { ctrlKey: true, code: "KeyZ" }],
  ["z", { ctrlKey: true, shiftKey: true, code: "KeyZ" }],
  ["y", { ctrlKey: true, code: "KeyY" }],
  ["Delete", { code: "Delete" }],
  ["Backspace", { code: "Backspace" }],
  ["a", { ctrlKey: true, code: "KeyA" }],
  ["v", { code: "KeyV" }],
  ["n", { code: "KeyN" }],
  ["+", { code: "Equal" }],
  ["-", { code: "Minus" }],
  ["0", { ctrlKey: true, code: "Digit0" }],
];

/**
 * Runs `body` from a clean board: no session and the chrome shown, and leaves it so.
 */
async function fresh(body: () => Promise<void> | void): Promise<void> {
  abandonDrawArea();
  useBoardStore.getState().setChromeHidden(false);
  try {
    await body();
  } finally {
    abandonDrawArea();
    useBoardStore.getState().setChromeHidden(false);
  }
}

Deno.test("with no area being drawn the same keys reach the board, so the rule is the session's", async () => {
  await fresh(() => {
    let reached = 0;
    for (const [key, modifiers] of PRESSES) {
      const board = keyBoard({ selection: ["a"] });
      board.press(key, modifiers);
      if (board.log.length > 0) reached++;
    }
    assert(reached >= 3, `only ${reached} of the keys did anything`);
  });
});

Deno.test("while an area is drawn no board shortcut runs, whatever the key or its modifiers", async () => {
  await fresh(() => {
    void beginDrawArea(null);
    assert(drawingArea());
    for (const [key, modifiers] of PRESSES) {
      const board = keyBoard({ selection: ["a"] });
      assertEquals(board.press(key, modifiers), "ignored", key);
      assertEquals(board.log, [], key);
    }
    // Hostile presses: no key, a long word, a prototype name and a lone modifier are ignored too.
    for (const key of ["", "constructor", "__proto__", "x".repeat(10_000), "Control", "Dead"]) {
      const board = keyBoard({ selection: ["a"] });
      assertEquals(board.press(key, {}), "ignored", key);
      assertEquals(board.log, [], key);
    }
  });
});

Deno.test("an undo in the middle of a drag leaves the area as drawn and the session open", async () => {
  await fresh(() => {
    void beginDrawArea(null);
    setDrawnArea(AREA);
    setDrawnArea({ ...AREA, w: 340 });
    const board = keyBoard({ selection: ["a"] });
    assertEquals(board.press("z", { ctrlKey: true, code: "KeyZ" }), "ignored");
    assertEquals(board.log, []);
    assertEquals(useDrawAreaStore.getState().active, {
      area: { ...AREA, w: 340 },
      changed: true,
    });
    assert(drawingArea());
  });
});

Deno.test("when the session ends the board's keys work again", async () => {
  await fresh(() => {
    void beginDrawArea(null);
    abandonDrawArea();
    assertFalse(drawingArea());
    const board = keyBoard({ selection: ["a"] });
    assertEquals(board.press("Delete", { code: "Delete" }), "handled");
    assert(board.log.length > 0);
  });
});

Deno.test("a board store that fails mid update leaves no session and the chrome as it was, and the failure is reported", async () => {
  await fresh(async () => {
    const failure = new RangeError("the store failed");
    const original = useBoardStore.getState().setChromeHidden;
    // The first call fails after the chrome flag is half set; the rollback call goes through.
    let calls = 0;
    useBoardStore.setState({
      setChromeHidden: (hidden: boolean) => {
        calls++;
        if (calls === 1) {
          useBoardStore.setState({ chromeHidden: hidden });
          throw failure;
        }
        original(hidden);
      },
    });
    try {
      assertThrows(() => void beginDrawArea(null), RangeError);
      assertFalse(drawingArea());
      assertEquals(useBoardStore.getState().chromeHidden, false);
      // The dialog's step hands the failure to the watchdog and leaves the dialog as it was.
      calls = 0;
      const heard = await reported(async () => {
        assertEquals(await keptArea((current) => beginDrawArea(current), null), null);
      });
      assertEquals(heard, [failure]);
      assertFalse(drawingArea());
      assertEquals(useBoardStore.getState().chromeHidden, false);
    } finally {
      useBoardStore.setState({ setChromeHidden: original });
    }
  });
});
