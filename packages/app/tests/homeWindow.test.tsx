/**
 * @module
 * Home's windowed boards (#2826, `homeWindow.tsx`): the columns a width gives, the boards cut into
 * rows, a row's guessed height, and the number of cards a thousand boards draw in the first frame,
 * in the grid and in the list. Hostile: widths and counts that are not numbers, and no boards.
 */
import { assert, assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { HOME_DEFAULTS } from "@notorious/protocol";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Boards, useHomeChoice } from "../src/homeBoards.tsx";
import {
  columnsFor,
  FOUR_COLUMNS_REM,
  rowGuess,
  rowsOf,
  THREE_COLUMNS_REM,
} from "../src/homeWindow.tsx";
import { ENTRY_ATTRIBUTE } from "../src/entryContextMenu.ts";
import { WithMessages } from "../src/withMessages.tsx";
import type { TreeEntry } from "../src/types.ts";

Deno.test("home window: two, three and four columns at 52 and 70 rem, as before", () => {
  assertEquals(columnsFor(500, 16), 2);
  assertEquals(columnsFor(THREE_COLUMNS_REM * 16 - 1, 16), 2);
  assertEquals(columnsFor(THREE_COLUMNS_REM * 16, 16), 3);
  assertEquals(columnsFor(FOUR_COLUMNS_REM * 16 - 1, 16), 3);
  assertEquals(columnsFor(FOUR_COLUMNS_REM * 16, 16), 4);
  // A larger rem moves the steps with it.
  assertEquals(columnsFor(FOUR_COLUMNS_REM * 16, 20), 3);
});

Deno.test("home window: a width or a rem that is not a number gives the middle step", () => {
  for (const bad of [0, -1, Number.NaN, Infinity, -Infinity]) {
    assertEquals(columnsFor(bad, 16), 3, String(bad));
    assertEquals(columnsFor(1_000, bad), 3, String(bad));
  }
});

Deno.test("home window: the boards are cut into rows of the columns, the last holding the rest", () => {
  const items = Array.from({ length: 10 }, (_value, at) => at);
  assertEquals(rowsOf(items, 4), [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9]]);
  assertEquals(rowsOf(items, 1).length, 10);
  assertEquals(rowsOf([], 4), []);
  // A column count that is not a whole number of at least one is one, or its floor.
  for (const bad of [0, -3, Number.NaN, Infinity, 0.5]) {
    assertEquals(rowsOf(items, bad).length, 10, String(bad));
  }
  assertEquals(rowsOf(items, 3.9).length, 4);
});

Deno.test("home window: a row's guessed height grows with the card and never goes under its caption", () => {
  assert(rowGuess(1_200, 4) > rowGuess(600, 4));
  assert(rowGuess(1_200, 2) > rowGuess(1_200, 4));
  for (const bad of [0, -5, Number.NaN]) {
    const guess = rowGuess(bad, 3);
    assert(Number.isFinite(guess) && guess > 0, String(bad));
  }
  assert(Number.isFinite(rowGuess(1_000, 0)) && rowGuess(1_000, 0) > 0);
});

/**
 * One board of the project, made at the moment its number says.
 */
function board(at: number, name = `Board ${at}`): TreeEntry {
  const documentId = `01JB8Q40000000000000${String(at).padStart(6, "0")}`;
  return { id: `${name}@1`, kind: "board", name, parent: "p@1", index: at, documentId };
}

/**
 * How many board cards or rows Home draws for `boards` in `view`.
 */
function drawnCount(view: "grid" | "list", boards: readonly TreeEntry[]): number {
  useHomeChoice.setState({
    vault: "01JB8Q00000000000000000VZT",
    chosen: { ...HOME_DEFAULTS, view },
  });
  const html = renderToStaticMarkup(
    <WithMessages slice="vault">
      <Boards
        boards={boards}
        summaries={{}}
        open={() => {}}
        menu={() => {}}
        start={() => {}}
        vault="01JB8Q00000000000000000VZT"
        recent={[]}
      />
    </WithMessages>,
  );
  return html.split(`${ENTRY_ATTRIBUTE}="`).length - 1;
}

Deno.test("home window: a thousand boards draw a bounded number of cards in the first frame", () => {
  const many = Array.from({ length: 1_000 }, (_value, at) => board(at));
  const grid = drawnCount("grid", many);
  const list = drawnCount("list", many);
  // The first frame draws the rows an 800 pixel view holds and a few round them, never the 1,000.
  assert(grid > 0 && grid <= 60, `${grid} cards`);
  assert(list > 0 && list <= 60, `${list} rows`);
});

Deno.test("home window: few boards all draw, none draw none, hostile names draw as text", () => {
  assertEquals(drawnCount("grid", [board(1), board(2), board(3)]), 3);
  assertEquals(drawnCount("list", [board(1), board(2), board(3)]), 3);
  const names = PROTOTYPE_WORDS.map((word, at) => board(at, word));
  assertEquals(drawnCount("grid", names), names.length);
});
