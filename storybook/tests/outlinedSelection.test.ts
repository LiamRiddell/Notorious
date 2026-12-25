/**
 * @module
 * Tests for the boards the performance probe reads with ovals others selected (#4274, ADR-0689,
 * ../scripts/outlinedSelectionProbe.ts and ../harness/outlinedSelectionFixtures.ts): the agent's board
 * is measured beside the largest one against the shapes board's budget, the crowd's is on no list,
 * every selected block is an oval of a board that is otherwise the shapes board, and the camera the
 * probe sets keeps every one of the agent's ovals on screen, large enough to be outlined, all the way
 * round its pan.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_GENERATED_BLOCKS } from "../harness/fixtures/baseBoards.ts";
import { shapesGeneratedBoard } from "../harness/fixtures/styleBoards.ts";
import {
  outlinedSelectionBoard,
  type OvalSelectors,
  ovalSelectors,
} from "../harness/outlinedSelectionFixtures.ts";
import { LATER_BOARDS } from "../scripts/besideBoards.ts";
import { budgetOf } from "../scripts/frameStatistics.ts";
import {
  CROWD_SELECTION_STORY,
  OUTLINED_SELECTION_BOARD,
  SELECTION_VIEWS,
  selectionViewScript,
} from "../scripts/outlinedSelectionProbe.ts";
import { BESIDE_BOARDS, PROBE_BLOCKS } from "../scripts/performanceProbe/probeSetup.ts";
import { besideBoardReports } from "../scripts/performanceProbe/probeMeasure.ts";

const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

/**
 * The probe's screen, and how far its pan circles from where it starts.
 */
const SCREEN = { width: 1280, height: 800 };
const PAN_RADIUS = 200;

/**
 * The camera a script sets on `board`, run as the page runs it, or null when it sets none.
 */
function cameraSetBy(script: string, board: ReturnType<typeof outlinedSelectionBoard>) {
  const set: { x: number; y: number; zoom: number }[] = [];
  const blocks = new Map(board.blocks.map((block) => [block.id, block]));
  const page = {
    notoriousStoryHarness: {
      block: (id: string) => blocks.get(id),
      setCamera: (camera: { x: number; y: number; zoom: number }) => set.push(camera),
    },
  };
  // The script reads the page's own global, so it is given one that holds the board.
  const answer: unknown = new Function("globalThis", `return ${script}`)(page);
  assertEquals(answer, set.length === 1);
  return set[0] ?? null;
}

Deno.test("outlined selection: the agent's board is held to the shapes board's budget and the crowd's is on no list", async () => {
  assert(BESIDE_BOARDS.includes(OUTLINED_SELECTION_BOARD));
  assert(LATER_BOARDS.includes(OUTLINED_SELECTION_BOARD));
  assertEquals(OUTLINED_SELECTION_BOARD.minimumBlocks, PROBE_BLOCKS);
  const budget = budgetOf(BUDGETS, OUTLINED_SELECTION_BOARD.budget);
  assertEquals(OUTLINED_SELECTION_BOARD.budget, "canvas.pan-zoom.shapes.fps");
  assertEquals(budget, { limit: 60, kind: "min", unit: "fps" }, "the limit is not lowered");
  assert(!BESIDE_BOARDS.some((board) => board.story === CROWD_SELECTION_STORY));
  // A board that was not measured is null, never a pass.
  assertEquals(besideBoardReports(BUDGETS, new Map())["outlinedSelection"], null);
  // The stories' ids follow their exports' names, and each play brings the selections it is named for.
  const stories = await Deno.readTextFile(
    new URL("../../packages/canvas/stories/board.stories.tsx", import.meta.url),
  );
  assert(
    /export const LargestOutlinedSelectionBoard[\s\S]{0,300}othersSelectOvals\("agent"\)/
      .test(stories),
  );
  assert(
    /export const LargestCrowdSelectionBoard[\s\S]{0,300}othersSelectOvals\("crowd"\)/
      .test(stories),
  );
});

Deno.test("outlined selection: an agent selects 200 ovals, and fifteen people 500 each with none shared", () => {
  const expected: readonly (readonly [OvalSelectors, number, number, "agent" | "person"])[] = [
    ["agent", 1, 200, "agent"],
    ["crowd", 15, 500, "person"],
  ];
  for (const [selectors, people, each, kind] of expected) {
    const peers = ovalSelectors(selectors);
    assertEquals(peers.length, people);
    assertEquals(new Set(peers.map((peer) => peer.session)).size, people, "a session each");
    assert(peers.every((peer) => peer.kind === kind && peer.selection?.length === each));
    const ids = peers.flatMap((peer) => peer.selection ?? []);
    assertEquals(new Set(ids).size, people * each, "no oval twice");
  }
});

Deno.test("outlined selection: every selected block is an oval and the rest is the shapes board", () => {
  const shapes = shapesGeneratedBoard(MAX_GENERATED_BLOCKS);
  for (const selectors of ["agent", "crowd"] as const) {
    const board = outlinedSelectionBoard(MAX_GENERATED_BLOCKS, selectors);
    assertEquals(board.blocks.length, PROBE_BLOCKS);
    const ovals = new Set(ovalSelectors(selectors).flatMap((peer) => peer.selection ?? []));
    for (const [at, block] of board.blocks.entries()) {
      if (ovals.has(block.id)) {
        assertEquals([block.kind, block.style.shape], ["shape", "circle"], block.id);
      } else {
        assertEquals(block, shapes.blocks[at]);
      }
    }
    assert(board.results.every((result) => !ovals.has(result.block)), "an oval works nothing out");
  }
  // A count that is none holds nothing, as every generated board does.
  for (const count of [0, -1, Number.NaN, "10", null]) {
    assertEquals(outlinedSelectionBoard(count, "agent").blocks.length, 0, String(count));
  }
});

Deno.test("outlined selection: the probe's camera keeps all 200 ovals whole on screen and outlined round the whole pan", () => {
  const board = outlinedSelectionBoard(MAX_GENERATED_BLOCKS, "agent");
  const selected = new Set(ovalSelectors("agent").flatMap((peer) => peer.selection ?? []));
  const ovals = board.blocks.filter((block) => selected.has(block.id));
  const camera = present(
    cameraSetBy(selectionViewScript(OUTLINED_SELECTION_BOARD.story, SCREEN), board),
    "the camera",
  );
  for (let degrees = 0; degrees < 360; degrees += 5) {
    // The pan starts at the right of its circle, so the board goes left by up to twice the radius.
    const angle = degrees * Math.PI / 180;
    const moved = { x: (Math.cos(angle) - 1) * PAN_RADIUS, y: Math.sin(angle) * PAN_RADIUS };
    for (const oval of ovals) {
      const left = (oval.x - camera.x) * camera.zoom + moved.x;
      const top = (oval.y - camera.y) * camera.zoom + moved.y;
      const [wide, high] = [oval.w * camera.zoom, oval.h * camera.zoom];
      assert(left >= 0 && left + wide <= SCREEN.width, `${oval.id} across at ${degrees}`);
      assert(top >= 0 && top + high <= SCREEN.height, `${oval.id} down at ${degrees}`);
      assert(Math.max(wide, high) >= 12, "wide enough to be outlined");
    }
  }
});

Deno.test("outlined selection: each view's corners are the first and the last oval selected", () => {
  for (
    const [story, selectors] of [
      [OUTLINED_SELECTION_BOARD.story, "agent"],
      [CROWD_SELECTION_STORY, "crowd"],
    ] as const
  ) {
    const view = present(SELECTION_VIEWS.get(story), story);
    const ids = ovalSelectors(selectors).flatMap((peer) => peer.selection ?? []).toSorted();
    assertEquals([view.first, view.last], [ids.at(0), ids.at(-1)]);
    assertStringIncludes(selectionViewScript(story, SCREEN), `zoom: ${view.zoom}`);
  }
});

Deno.test("hostile: any other story, a page with no harness and a board without the ovals move no camera", () => {
  for (const story of ["canvas-board--largest-shapes-board", ...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertEquals(selectionViewScript(story, SCREEN), "false", story);
  }
  const script = selectionViewScript(OUTLINED_SELECTION_BOARD.story, SCREEN);
  assertEquals(new Function("globalThis", `return ${script}`)({}), false);
  assertEquals(cameraSetBy(script, outlinedSelectionBoard(0, "agent")), null);
});
