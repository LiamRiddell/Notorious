/**
 * @module
 * Back in the board island (#418, ADR-0462): drawn before the path while a board link opened the
 * board shown, named for the board it goes to, which is the last board on the way back still in
 * the vault; never in the title bar, and never on Home, which has no island.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardIslandBody, type BoardIslandState } from "../src/boardIsland.tsx";
import { AppTitleBar, titleBarStyle } from "../src/titleBar.tsx";
import { backTarget, type WayBackStep } from "../src/wayBack.ts";
import type { TreeEntry } from "../src/types.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan",
  parent: null,
  index: 0,
  documentId: null,
};
const BUDGET: TreeEntry = {
  id: "3@1",
  kind: "board",
  name: "Budget",
  parent: "1@1",
  index: 0,
  documentId: "01JB8Q00000000000000000BUD",
};
const PLAN: TreeEntry = {
  ...BUDGET,
  id: "4@1",
  name: "Plan",
  documentId: "01JB8Q00000000000000000PLN",
};

/**
 * The island's state for the budget board, with `back` as given.
 */
function island(back: BoardIslandState["back"]): BoardIslandState {
  const nothing = () => {};
  return {
    board: { id: BUDGET.id, name: "Budget", project: "Japan" },
    vault: "My vault",
    working: false,
    renaming: false,
    menu: { open: false, items: [] },
    back,
    actions: {
      goTo: nothing,
      go: nothing,
      boardMenu: nothing,
      boardCommand: nothing,
      commitRename: nothing,
      cancelRename: nothing,
    },
  };
}

Deno.test("back: names the board Back goes to, and leaves the way back as it is", () => {
  const way: WayBackStep[] = [
    { entry: PLAN.id, camera: null, block: null },
    { entry: "9@9", camera: null, block: null },
  ];
  // The last step's board was deleted: Back goes to Plan.
  assertEquals(backTarget(way, [PROJECT, BUDGET, PLAN])?.name, "Plan");
  assertEquals(way.length, 2);
  assertEquals(backTarget([], [PLAN]), null);
  assertEquals(backTarget(way, []), null);
  assertEquals(backTarget([{ entry: PROJECT.id, camera: null, block: null }], [PROJECT]), null);
});

Deno.test("island: Back shows only while there is a way back, before the path", () => {
  const withBack = renderToStaticMarkup(
    <BoardIslandBody state={island({ label: "Plan", onBack: () => {} })} />,
  );
  assertStringIncludes(withBack, "Back to Plan");
  assert(
    withBack.indexOf("Back to Plan") < withBack.indexOf("board-island-path"),
    "Back comes before the path",
  );
  const without = renderToStaticMarkup(
    <BoardIslandBody state={island(null)} />,
  );
  assert(!without.includes("Back to"));
  // A hostile name stays text.
  const hostile = renderToStaticMarkup(
    <BoardIslandBody
      state={island({
        label: "<img src=x onerror=alert(1)>",
        onBack: () => {},
      })}
    />,
  );
  assert(!hostile.includes("<img"));
});

Deno.test("title bar: never draws Back or a board part", () => {
  const bar = renderToStaticMarkup(<AppTitleBar vault actions={{}} />);
  assert(!bar.includes("Back to"));
  assert(!bar.includes("board-island"));
});

Deno.test("title bar: stops at the docked column's edge and has no margin with none (#3704)", () => {
  assertEquals(titleBarStyle(40, 400), { "--topbar-height": "40px", marginInlineEnd: 400 });
  assertEquals(titleBarStyle(40, 0), { "--topbar-height": "40px" });
  // Hostile widths leave the bar whole: never a negative or infinite margin.
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(titleBarStyle(33, bad), { "--topbar-height": "33px" }, String(bad));
  }
});
