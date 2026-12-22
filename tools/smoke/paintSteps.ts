/**
 * @module
 * The first paint and skeleton runs on the built app (#1716, `paintPlan.ts`): each run makes its
 * fixture in the scratch vault, then goes between Home and a board as a person does and reads
 * what the page painted. A probe the run arms just before a press keeps the time of the release
 * (when a click chooses) and of every animation frame after it. The first frame that has what the
 * run asks for in the page (the board's canvas, or Home's frame with its cards or skeletons) is
 * the frame that painted it, and the probe stamps the next frame's start as its time, so it is
 * never read early. The swap run reads the same frames between the board's `first.frame` and
 * `loaded` marks (`packages/app/src/openMarks.ts`).
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Run as Paint run
 *   participant Page as The app's page
 *   Run->>Page: arm: the next release is the press
 *   Run->>Page: press Home, or a board's card
 *   Page->>Page: every frame: is what was asked for in the page?
 *   Page-->>Run: the press, the painted frame, every frame, the marks
 * ```
 */
import { join } from "@std/path";
import { fieldsOf, list, nullable, number, read, text } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import type { RunningApp } from "./appProcess.ts";
import { appState, boardBlocks, menuOf } from "./everydaySteps.ts";
import { chooseFromMainMenuThen } from "./mainMenu.ts";
import { type PageDriver, pause, waitFor } from "./pageDriver.ts";
import { printLine } from "../terminal.ts";
import { profileFile, saveProfile, startProfile } from "./paintDiagnostics.ts";
import type { StepRecorder } from "./runReport.ts";
import type { ScratchLayout } from "./scratchFolders.ts";
import {
  canvasChanges,
  displayLine,
  HOME_BOARDS,
  homeBoardName,
  homeNoteCall,
  MEASURED_PAINTS,
  newBoardTime,
  notesCanvas,
  PAINT_RUNS,
  type PaintProbe,
  type PaintReading,
  paintReading,
  type PaintRun,
  paintTime,
  START_BOARD,
  SWAP_BLOCKS,
  SWAP_BOARD,
  swapLongFrames,
  swapTime,
  WARM_PAINTS,
  WATCH_MS,
} from "./paintPlan.ts";
import { TEN_THOUSAND_NAME, tenThousandCanvas } from "./picturePlan.ts";

/**
 * How long an import of a fixture may take until the vault holds it.
 */
export const IMPORT_TIMEOUT_MS = 600_000;

/**
 * How long the run waits after a probe's watch before the next open.
 */
export const SETTLE_MS = 600;

/**
 * Where the page holds the probe.
 */
const PROBE = "globalThis.notoriousPaintProbe";

/**
 * What each run asks the page to have painted, as an expression over the page: the board's
 * canvas, Home's frame with a card or a skeleton in it, or nothing (the swap reads the frames).
 */
const PAINTED: Readonly<Record<PaintRun, string>> = Object.freeze({
  board: `(() => {
    for (const canvas of document.querySelectorAll("canvas")) {
      const box = canvas.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) return true;
    }
    return false;
  })()`,
  home: `document.querySelector(
    '[role="tabpanel"][aria-label="Home"] [data-skeleton], [role="tabpanel"][aria-label="Home"] [role="list"] > *'
  ) !== null`,
  swap: "false",
  newBoard: "false",
});

/**
 * The script that arms the probe for `run`: the next press and release are kept, and from the
 * release every frame's time is kept for `WATCH_MS`, with the time of the frame after the first
 * one that painted what was asked for.
 */
export function armScript(run: PaintRun): string {
  // The script is one expression the page evaluates, so the probe is armed before the press.
  return `(() => {
    const probe = { pressedAt: null, paintedAt: null, frames: [], seen: false, loaf: [] };
    ${PROBE} = probe;
    probe.canvases = [];
    new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target;
        if (record.type === "childList") {
          for (const node of record.addedNodes) {
            if (node instanceof HTMLCanvasElement) probe.canvases.push({ at: performance.now(), what: "canvas added " + node.width + "x" + node.height });
          }
        } else if (target instanceof HTMLCanvasElement) {
          probe.canvases.push({ at: performance.now(), what: "canvas " + record.attributeName + " now " + target.width + "x" + target.height + " style " + target.style.width + "x" + target.style.height });
        }
      }
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["width", "height", "style"] });
    try {
      new PerformanceObserver((entries) => {
        for (const entry of entries.getEntries()) {
          probe.loaf.push({
            start: entry.startTime,
            duration: entry.duration,
            renderStart: entry.renderStart ?? entry.startTime,
            styleStart: entry.styleAndLayoutStart ?? entry.startTime,
            scripts: (entry.scripts ?? []).map((script) => ({
              name: script.sourceFunctionName ?? "",
              source: String(script.sourceURL ?? "").slice(-48),
              invoker: script.invokerType ?? "",
              duration: script.duration,
              forced: script.forcedStyleAndLayoutDuration ?? 0,
            })),
          });
        }
      }).observe({ type: "long-animation-frame" });
    } catch (error) {
      probe.loafError = String(error);
    }
    addEventListener("pointerup", (event) => {
      probe.pressedAt = event.timeStamp;
      const watch = (now) => {
        probe.frames.push(now);
        if (probe.seen && probe.paintedAt === null) probe.paintedAt = now;
        if (!probe.seen && (${PAINTED[run]})) probe.seen = true;
        if (now - probe.pressedAt < ${WATCH_MS}) requestAnimationFrame(watch);
        else probe.done = true;
      };
      requestAnimationFrame(watch);
    }, { capture: true, once: true });
    return true;
  })()`;
}

/**
 * The script that reads the probe once its watch is over: null before.
 */
export const READ_SCRIPT = `(() => {
  const probe = ${PROBE};
  if (probe === undefined || probe === null || probe.done !== true) return null;
  const mark = (step) =>
    performance.getEntriesByName("notorious.board.open." + step, "mark").at(-1)?.startTime ?? null;
  return {
    pressedAt: probe.pressedAt,
    paintedAt: probe.paintedAt,
    frames: probe.frames,
    firstFrameAt: mark("first.frame"),
    loadedAt: mark("loaded"),
    loaf: probe.loaf ?? [],
    canvases: probe.canvases ?? [],
  };
})()`;

/**
 * A time in the page's clock, in milliseconds.
 */
const CLOCK = number({ min: 0, max: 86_400_000 });

/**
 * What the page answers.
 */
const PROBE_READING = fieldsOf({
  pressedAt: CLOCK,
  paintedAt: nullable(CLOCK),
  frames: list(CLOCK, { max: 100_000 }),
  firstFrameAt: nullable(CLOCK),
  loadedAt: nullable(CLOCK),
  canvases: list(fieldsOf({ at: CLOCK, what: text({ max: 300 }) }), { max: 10_000 }),
  loaf: list(
    fieldsOf({
      start: CLOCK,
      duration: number({ min: 0, max: 86_400_000 }),
      renderStart: CLOCK,
      styleStart: CLOCK,
      scripts: list(
        fieldsOf({
          name: text({ max: 200 }),
          source: text({ max: 200 }),
          invoker: text({ max: 100 }),
          duration: number({ min: 0, max: 86_400_000 }),
          forced: number({ min: 0, max: 86_400_000 }),
        }),
        { max: 200 },
      ),
    }),
    { max: 10_000 },
  ),
});

/**
 * Reads the probe once the page has finished watching.
 */
async function readProbe(page: PageDriver): Promise<PaintProbe> {
  const found = await waitFor(
    "the probe's watch to end",
    async () => await page.evaluate(READ_SCRIPT),
    WATCH_MS + 10_000,
  );
  return read(PROBE_READING, found, "the paint probe");
}

/**
 * Writes a JSON Canvas file for a board into the scratch profile and answers its path.
 */
async function writeCanvas(layout: ScratchLayout, name: string, text: string): Promise<string> {
  const file = join(layout.home, "Documents", `${name}.canvas`);
  await Deno.writeTextFile(file, text);
  return file;
}

/**
 * Whether the vault holds a board named `name`, and shows it.
 */
async function shows(page: PageDriver, name: string): Promise<string | null> {
  const state = await appState(page);
  const named = state.entries.find((entry) => entry.kind === "board" && entry.name === name);
  return named !== undefined && named.documentId === (state.vault?.board ?? null)
    ? named.documentId
    : null;
}

/**
 * Imports `text` as the board `name`, which opens it, and answers its id once the vault holds
 * `blocks` blocks on it.
 */
export async function importBoard(
  page: PageDriver,
  layout: ScratchLayout,
  name: string,
  text: string,
  blocks: number,
): Promise<string> {
  await page.chooseFiles("#board-import", [await writeCanvas(layout, name, text)]);
  const id = await waitFor(
    `the board "${name}" on screen`,
    () => shows(page, name),
    IMPORT_TIMEOUT_MS,
  );
  await waitFor(`all ${blocks} blocks of "${name}"`, async () => {
    return (await boardBlocks(page, id)).length === blocks ? true : null;
  }, IMPORT_TIMEOUT_MS);
  return id;
}

/**
 * What `vault.board.create` answers that this run reads: the new board's document.
 */
const BOARD_MADE = fieldsOf({ board: text({ max: 26 }) });

/**
 * What `app.state` answers that this run reads of the tree: each entry's id, kind and name.
 */
const TREE_IDS = fieldsOf({
  entries: list(
    fieldsOf({ id: text({ max: 200 }), kind: text({ max: 20 }), name: text({ max: 200 }) }),
    { max: 100_000 },
  ),
});

/**
 * Makes the Home fixture, `HOME_BOARDS` boards of one note each, through the registered commands
 * a person's New board and an agent's calls run: `vault.board.create` in the first project, then
 * `board.block.add` for the note. The app imports one canvas or many Markdown files at a time and
 * a folder of at most 200 boards, so the 1,000 boards are not a file choice. A command the core
 * refuses stops the run at once with its board's name, and the run checks the vault lists every
 * board before it goes on, rather than waiting minutes for a fixture that was never made.
 */
export async function makeHomeBoards(page: Pick<PageDriver, "request">): Promise<void> {
  // The boards go in the first project the run made.
  const tree = read(TREE_IDS, await page.request("app.state", {}), "app.state");
  const project = tree.entries.find((entry) => entry.kind === "project");
  if (project === undefined) {
    throw new InvalidOperationError({ message: "the vault has no project to make boards in" });
  }
  for (let index = 0; index < HOME_BOARDS; index++) {
    // One board and its note at a time, so a refusal names the board it came at.
    const name = homeBoardName(index);
    const made = read(
      BOARD_MADE,
      await page.request("command.run", {
        command: "vault.board.create",
        input: { name, parent: project.id },
      }),
      `vault.board.create for ${name}`,
    );
    const added = await page.request("board.run", {
      board: made.board,
      commands: [homeNoteCall(index)],
      note: null,
    });
    if (Reflect.get(Object(added), "ok") !== true) {
      throw new InvalidOperationError({ message: `the note of ${name} was not added` });
    }
  }
  // The vault must list every board before the opens are timed.
  const listed = read(TREE_IDS, await page.request("app.state", {}), "app.state").entries
    .filter((entry) => entry.kind === "board" && entry.name.startsWith("Home board ")).length;
  if (listed !== HOME_BOARDS) {
    throw new InvalidOperationError({
      message: `the vault lists ${listed} of ${HOME_BOARDS} Home boards after they were made`,
    });
  }
}

/**
 * Presses Home as a person does, with the probe armed first.
 */
async function openHome(page: PageDriver): Promise<void> {
  await waitFor("Home's button", () => page.elementCenter("button", "Home"));
  await page.evaluate(armScript("home"));
  await page.press("button", "Home");
}

/**
 * Presses the card of board `name` on Home, with the probe armed for `run` first.
 */
async function openFromHome(page: PageDriver, run: PaintRun, name: string): Promise<void> {
  const card = await waitFor(
    `the card of "${name}" on Home`,
    () => page.elementCenter('button, a, [role="link"], [role="button"]', name),
    60_000,
  );
  await page.evaluate(armScript(run));
  await page.click(card);
}

/**
 * Goes back to a board from Home and then to Home again, so the next open starts from Home.
 */
export async function backToHome(page: PageDriver): Promise<void> {
  await waitFor("Home's button", () => page.elementCenter("button", "Home"), 60_000);
  await page.press("button", "Home");
  await waitFor(
    "Home on screen",
    async () => (await page.evaluate(PAINTED.home)) === true ? true : null,
    60_000,
  );
  await pause(SETTLE_MS);
}

/**
 * Opens board `name` from Home `WARM_PAINTS + MEASURED_PAINTS` times, each read, and answers the
 * reading of the `MEASURED_PAINTS` after the warm ones.
 */
async function boardOpens(
  page: PageDriver,
  port: number,
  run: "board" | "swap",
  name: string,
  recorder: StepRecorder,
): Promise<PaintReading> {
  await backToHome(page);
  const times = await recorder.step(
    `open "${name}" ${MEASURED_PAINTS} times, each read`,
    async () => {
      const read: number[] = [];
      // A swap run asked to profile (`NOTORIOUS_SMOKE_PROFILE`) keeps the profiler on across every
      // open, since starting it holds the page for a moment, and saves the opens' probes with it.
      const profiling = run === "swap" ? profileFile() : null;
      const started = profiling === null ? null : await startProfile(page, port);
      const probes: PaintProbe[] = [];
      for (let count = 0; count < WARM_PAINTS + MEASURED_PAINTS; count++) {
        await openFromHome(page, run, name);
        const probe = await readProbe(page);
        probes.push(probe);
        const time = run === "board" ? paintTime(probe) : swapTime(probe);
        // A swap that is not quiet says which frames were long and what ran in them.
        if (run === "swap" && time !== null && time > 16.7) {
          for (const line of swapLongFrames(probe)) printLine(`  open ${count}: ${line}`);
          for (const line of canvasChanges(probe)) printLine(`  open ${count}: ${line}`);
        }
        if (count >= WARM_PAINTS && time !== null) read.push(time);
        await backToHome(page);
      }
      printLine(displayLine(probes));
      if (profiling !== null && started !== null) {
        await saveProfile(page, profiling, started, probes);
      }
      return read;
    },
  );
  return paintReading(run, times);
}

/**
 * Opens Home from a board `WARM_PAINTS + MEASURED_PAINTS` times, each read, and answers the
 * reading of the `MEASURED_PAINTS` after the warm ones.
 */
async function homeOpens(
  page: PageDriver,
  recorder: StepRecorder,
): Promise<PaintReading> {
  await backToHome(page);
  const times = await recorder.step(`open Home ${MEASURED_PAINTS} times, each read`, async () => {
    const read: number[] = [];
    const probes: PaintProbe[] = [];
    for (let count = 0; count < WARM_PAINTS + MEASURED_PAINTS; count++) {
      await openFromHome(page, "board", START_BOARD);
      await waitFor("the board on screen", () => shows(page, START_BOARD), 60_000);
      await pause(SETTLE_MS);
      await openHome(page);
      const probe = await readProbe(page);
      probes.push(probe);
      const time = paintTime(probe);
      if (count >= WARM_PAINTS && time !== null) read.push(time);
      await pause(SETTLE_MS);
    }
    printLine(displayLine(probes));
    return read;
  });
  return paintReading("home", times);
}

/**
 * Makes a board from the main menu's File, New board with the probe armed just before the last
 * press, so the probe's press is that one, and answers once the new board's name field has the
 * keyboard.
 */
async function pressNewBoard(page: PageDriver): Promise<void> {
  await chooseFromMainMenuThen(
    menuOf(page),
    async () => void await page.evaluate(armScript("newBoard")),
    "New board",
  );
}

/**
 * Makes a new board `WARM_PAINTS + MEASURED_PAINTS` times from the main menu, each read from the
 * press to the new board's first load, and answers the reading of the `MEASURED_PAINTS` after the
 * warm ones (`app.new-board.interactive`, #2053).
 */
async function newBoardOpens(page: PageDriver, recorder: StepRecorder): Promise<PaintReading> {
  const times = await recorder.step(
    `make a new board ${MEASURED_PAINTS} times, each read`,
    async () => {
      const read: number[] = [];
      const probes: PaintProbe[] = [];
      for (let count = 0; count < WARM_PAINTS + MEASURED_PAINTS; count++) {
        await pressNewBoard(page);
        const probe = await readProbe(page);
        probes.push(probe);
        const time = newBoardTime(probe);
        if (count >= WARM_PAINTS && time !== null) read.push(time);
        // The new board's name field has the keyboard: leave it as it is, ready for the next press.
        await page.key("Escape");
        await pause(SETTLE_MS);
      }
      printLine(displayLine(probes));
      return read;
    },
  );
  return paintReading("newBoard", times);
}

/**
 * Makes the fixture of `run` in the vault the run made, then answers the run's reading. A step
 * that fails stops the run.
 */
export async function measurePaint(
  run: PaintRun,
  app: RunningApp,
  layout: ScratchLayout,
  recorder: StepRecorder,
): Promise<PaintReading> {
  const page = app.page;
  // Every run opens from a small board, so the open starts from a board that is not the target.
  await recorder.step(
    `import "${START_BOARD}"`,
    () => importBoard(page, layout, START_BOARD, notesCanvas(1, START_BOARD), 1),
  );
  if (run === "newBoard") return await newBoardOpens(page, recorder);
  if (run === "home") {
    await recorder.step(`make ${HOME_BOARDS} boards`, () => makeHomeBoards(page));
    return await homeOpens(page, recorder);
  }
  const name = run === "board" ? TEN_THOUSAND_NAME : SWAP_BOARD;
  const text = run === "board" ? tenThousandCanvas() : notesCanvas(SWAP_BLOCKS, SWAP_BOARD);
  const blocks = run === "board" ? 10_000 : SWAP_BLOCKS;
  await recorder.step(
    `import "${name}", ${blocks} blocks`,
    () => importBoard(page, layout, name, text, blocks),
  );
  if (!Object.hasOwn(PAINT_RUNS, run)) {
    throw new InvalidOperationError({ message: `${run} is not a paint run` });
  }
  return await boardOpens(page, app.port, run, name, recorder);
}
