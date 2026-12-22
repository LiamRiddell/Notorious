/**
 * @module
 * The first paint and skeleton runs (#1716): the three budgets are in the budgets file with the
 * limits the specification gives, a reading is held to each (within, over, nothing measured, too
 * few opens), a swap is the longest gap inside its window, the fixtures hold what the budgets
 * name, the flags name their runs and the probe's scripts are valid. Hostile: frames that are not
 * numbers, a window with one frame, hostile titles in a fixture, an unknown flag.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { fieldsOf, read, text } from "@notorious/validation";
import { readBudgetsFile } from "../../../benchmarks/budgetCheck.ts";
import {
  displayLine,
  displayPace,
  HOME_BOARDS,
  homeBoardName,
  homeNoteCall,
  MIN_PAINTS,
  newBoardTime,
  notesCanvas,
  PAINT_RUNS,
  type PaintProbe,
  paintProblems,
  paintReading,
  paintTime,
  SWAP_TAIL_MS,
  swapLongFrames,
  swapTime,
} from "../../smoke/paintPlan.ts";
import { armScript, makeHomeBoards, READ_SCRIPT } from "../../smoke/paintSteps.ts";
import { parseOptions } from "../../smokeWindows.ts";

/**
 * A probe with the given parts.
 */
function probe(parts: Partial<PaintProbe>): PaintProbe {
  return {
    pressedAt: 1_000,
    paintedAt: 1_080,
    frames: [],
    firstFrameAt: null,
    loadedAt: null,
    ...parts,
  };
}

Deno.test("paint plan: the three budgets are in the budgets file at the specification's limits", async () => {
  const file = await readBudgetsFile();
  const text = JSON.stringify(file);
  for (const run of Object.values(PAINT_RUNS)) assert(text.includes(run.budget), run.budget);
  const holds = (id: string, value: number) =>
    paintProblems(file, { ...paintReading("board", Array(20).fill(value)), run: "board" }).length +
    (id === "" ? 1 : 0);
  assertEquals(holds("app.first-paint.board", 99), 0);
  assertEquals(holds("app.first-paint.board", 101), 1);
});

Deno.test("paint plan: each run is held to its own budget, and too few opens or none are problems", async () => {
  const file = await readBudgetsFile();
  assertEquals(paintProblems(file, paintReading("home", Array(12).fill(90))), []);
  assertEquals(paintProblems(file, paintReading("home", Array(12).fill(120))).length, 1);
  assertEquals(paintProblems(file, paintReading("swap", Array(12).fill(16.6))), []);
  assertEquals(paintProblems(file, paintReading("swap", Array(12).fill(33.4))).length, 1);
  const few = paintProblems(file, paintReading("board", Array(MIN_PAINTS - 1).fill(50)));
  assert(few.some((problem) => problem.includes("fewer than")));
  const none = paintProblems(file, paintReading("board", []));
  assert(none.some((problem) => problem.includes("nothing painted")));
});

Deno.test("paint plan: a reading is the nearest ranks of the times, rounded to a tenth", () => {
  const reading = paintReading("board", [10, 20, 30, 40, 50, 60, 70, 80, 90, 100.04]);
  assertEquals([reading.p95Ms, reading.medianMs, reading.maxMs, reading.opens], [100, 50, 100, 10]);
  assert(Number.isNaN(paintReading("home", []).p95Ms));
});

Deno.test("paint plan: the paint time is from the press to the painted frame, or none", () => {
  assertEquals(paintTime(probe({})), 80);
  assertEquals(paintTime(probe({ paintedAt: null })), null);
});

Deno.test("paint plan: the swap is the longest gap between frames inside its window", () => {
  const frames = [900, 950, 1000, 1017, 1034, 1084, 1100, 1116, 1500 + SWAP_TAIL_MS + 100];
  assertEquals(swapTime(probe({ frames, firstFrameAt: 1000, loadedAt: 1100 })), 50);
  // Frames before the first frame and after the tail are not the swap's.
  assertEquals(swapTime(probe({ frames, firstFrameAt: 1084, loadedAt: 1100 })), 16);
});

Deno.test("paint plan: a swap with no marks, one frame or hostile frames reads as nothing", () => {
  assertEquals(swapTime(probe({ frames: [1, 2, 3] })), null);
  assertEquals(swapTime(probe({ frames: [1000], firstFrameAt: 900, loadedAt: 1000 })), null);
  const hostile = [Number.NaN, Number.POSITIVE_INFINITY, 1000, 1017];
  assertEquals(swapTime(probe({ frames: hostile, firstFrameAt: 900, loadedAt: 1000 })), 17);
});

Deno.test("paint plan: the fixtures hold the blocks and boards the budgets name", () => {
  const canvas = JSON.parse(notesCanvas(500, "Five hundred"));
  assertEquals(canvas.nodes.length, 500);
  assertEquals(new Set(canvas.nodes.map((node: { id: string }) => node.id)).size, 500);
  assertEquals(HOME_BOARDS, 1_000);
  assertEquals(homeBoardName(0), "Home board 1");
  assertEquals(homeBoardName(HOME_BOARDS - 1), "Home board 1000");
  // A title is text in the card, never markup the file carries out of its place.
  const hostile = JSON.parse(notesCanvas(1, '"}],"x":[{<script>'));
  assertEquals(hostile.nodes.length, 1);
  assertEquals(JSON.parse(notesCanvas(0, "none")).nodes, []);
});

Deno.test("paint plan: each flag names its run and an unknown flag is refused", () => {
  assertEquals(parseOptions(["--first-paint-board"]).paint, "board");
  assertEquals(parseOptions(["--first-paint-home", "--enforce"]).paint, "home");
  assertEquals(parseOptions(["--skeleton-swap", "--skip-build"]).paint, "swap");
  assertEquals(parseOptions([]).paint, null);
  assertThrows(() => parseOptions(["--first-paint-boards"]));
  assertThrows(() => parseOptions(["__proto__"]));
});

Deno.test("paint plan: the probe's scripts are valid and arm for every run", () => {
  for (const run of ["board", "home", "swap"] as const) {
    // A script that does not parse would only be found on the built app.
    new Function(`return ${armScript(run)};`);
  }
  new Function(`return ${READ_SCRIPT};`);
  assert(armScript("board").includes("canvas"));
  assert(armScript("home").includes("data-skeleton"));
});

/**
 * What the fake core reads of `vault.board.create`'s input.
 */
const MAKE_INPUT = fieldsOf({ name: text({ max: 200 }), parent: text({ max: 200 }) });

/**
 * A page that answers the Home fixture's requests as the core does, and keeps what it was asked:
 * `refuse` makes the note of that board number refuse, `hide` drops that many boards from the list.
 */
function homeCore(options: { refuse?: number; hide?: number; project?: boolean } = {}) {
  const asked: string[] = [];
  const names: string[] = [];
  return {
    asked,
    page: {
      request(method: string, params: Record<string, unknown>): Promise<unknown> {
        asked.push(method);
        // The tree: the project, then the boards made so far less the ones hidden.
        if (method === "app.state") {
          const entries = [
            ...(options.project === false
              ? []
              : [{ id: "1@9", kind: "project", name: "Groceries" }]),
            ...names.slice(0, names.length - (options.hide ?? 0)).map((name, at) => ({
              id: `${at + 2}@9`,
              kind: "board",
              name,
            })),
          ];
          return Promise.resolve({ entries });
        }
        // A board made answers its document; the name must be a text and the parent the project.
        if (method === "command.run") {
          const input = read(MAKE_INPUT, Reflect.get(params, "input"), "vault.board.create");
          assertEquals(input.parent, "1@9", "boards are made in the project");
          names.push(input.name);
          return Promise.resolve({ board: `01M8JH9EF9366EH4PRG5J${names.length}`, created: "x" });
        }
        return Promise.resolve({ ok: options.refuse !== names.length });
      },
    },
  };
}

Deno.test("home fixture: a note call names its board, a title and two points, and nothing hostile", () => {
  const call = homeNoteCall(0);
  assertEquals(call.command, "board.block.add");
  assertEquals(call.input.block["title"], "Home board 1");
  assertEquals(call.input.block["kind"], "note");
  assertEquals(call.input.block["text"], "- first point\n- second point");
  assertEquals(homeNoteCall(999).input.block["id"], "home-note-1000");
  assertEquals(
    new Set(Array.from({ length: 50 }, (_, at) => homeNoteCall(at).input.block["id"])).size,
    50,
  );
});

Deno.test("home fixture: every board is made in the project with a note, and the listing is checked", async () => {
  const core = homeCore();
  await makeHomeBoards(core.page);
  assertEquals(core.asked.filter((method) => method === "command.run").length, HOME_BOARDS);
  assertEquals(core.asked.filter((method) => method === "board.run").length, HOME_BOARDS);
});

Deno.test("home fixture: no project, a refused note or a short listing stops the run at once", async () => {
  await assertRejects(() => makeHomeBoards(homeCore({ project: false }).page), Error, "no project");
  const refusing = homeCore({ refuse: 3 });
  await assertRejects(() => makeHomeBoards(refusing.page), Error, "Home board 3");
  assertEquals(
    refusing.asked.filter((method) => method === "command.run").length,
    3,
    "it did not go on to the other boards",
  );
  await assertRejects(
    () => makeHomeBoards(homeCore({ hide: 1 }).page),
    Error,
    "999 of 1000 Home boards",
  );
});

Deno.test("paint plan: the long frames of the swap are named, the longest first, in its window", () => {
  // A frame of the swap is a long animation frame with its scripts.
  const script = (name: string, duration: number) => ({
    name,
    source: "page.js",
    invoker: "user-callback",
    duration,
    forced: 0,
  });
  const loaf = [
    { start: 500, duration: 90, renderStart: 520, styleStart: 530, scripts: [script("early", 80)] },
    { start: 1_010, duration: 40, renderStart: 1_030, styleStart: 1_035, scripts: [] },
    {
      start: 1_060,
      duration: 70,
      renderStart: 1_080,
      styleStart: 1_090,
      scripts: [script("slice", 50)],
    },
    {
      start: 9_000,
      duration: 80,
      renderStart: 9_010,
      styleStart: 9_020,
      scripts: [script("late", 70)],
    },
  ];
  const lines = swapLongFrames(probe({ firstFrameAt: 1_000, loadedAt: 1_100, loaf }));
  assertEquals(lines.length, 2, "only the frames in the window");
  assert(lines[0]?.includes("70 ms") && lines[0].includes("slice"), lines[0]);
  assert(lines[1]?.includes("no script"), lines[1]);
  assertEquals(swapLongFrames(probe({ firstFrameAt: 1_000, loadedAt: 1_100 })), []);
  assertEquals(swapLongFrames(probe({ firstFrameAt: null, loadedAt: 1_100, loaf })), []);
  assertEquals(swapLongFrames(probe({ firstFrameAt: 1_000, loadedAt: 1_100, loaf }), 1).length, 1);
});

Deno.test("paint plan: the display's pace is the median gap between frames, stalls left out", () => {
  const frames = [0, 8, 16, 24, 32, 100, 108, 116];
  const pace = displayPace([probe({ frames })]);
  assertEquals(pace?.medianMs, 8);
  assertEquals(pace?.hertz, 125);
  assertEquals(displayLine([probe({ frames })]), "display: frames every 8.0 ms (125 Hz)");
});

Deno.test("paint plan: hostile: no frames, one frame, frames out of order or not numbers read no pace", () => {
  assertEquals(displayPace([]), null);
  assertEquals(displayPace([probe({ frames: [5] })]), null);
  assertEquals(displayPace([probe({ frames: [10, 5, 0] })]), null);
  assertEquals(displayPace([probe({ frames: [0, Number.NaN, 8] })]), null);
  assertEquals(displayLine([]), "display: no frames read");
});

Deno.test("new board: the time is the press to the new board's first load, and an older load is not it", () => {
  assertEquals(newBoardTime(probe({ pressedAt: 1_000, loadedAt: 1_312.34 })), 312.3);
  assertEquals(newBoardTime(probe({ pressedAt: 1_000, loadedAt: 1_000 })), 0);
  assertEquals(newBoardTime(probe({ pressedAt: 1_000, loadedAt: 900 })), null);
  assertEquals(newBoardTime(probe({ pressedAt: 1_000, loadedAt: null })), null);
});

Deno.test("new board: the run's flag and budget are named, the budget is in the file at 500 ms", async () => {
  assertEquals(PAINT_RUNS.newBoard, { budget: "app.new-board.interactive", flag: "--new-board" });
  assertEquals(parseOptions(["--new-board", "--enforce"]).paint, "newBoard");
  const file = await readBudgetsFile();
  assertEquals(paintProblems(file, paintReading("newBoard", Array(12).fill(480))), []);
  assertEquals(paintProblems(file, paintReading("newBoard", Array(12).fill(520))).length, 1);
  assertEquals(paintProblems(file, paintReading("newBoard", [])).length >= 1, true);
});

Deno.test("new board: the probe is armed for the new board run and reads like the others", () => {
  assert(armScript("newBoard").includes("pointerup"));
  assert(READ_SCRIPT.includes("loadedAt"));
});
