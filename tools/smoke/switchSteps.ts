/**
 * @module
 * The board switch run on the built app (#1443, `switchPlan.ts`): imports the two boards of
 * 1,000 blocks into the scratch vault, which loads both in the core, then switches between them
 * from the navigation panel as a person does, and reads each switch in the page. The
 * page's clock starts at the press on the board's name, read by a listener the run arms just
 * before it presses, and stops at the first frame the scene drew with the new board's blocks,
 * the `notorious.board.open.first.frame` User Timing mark the board controller makes with the
 * board's id (`packages/app/src/openMarks.ts`). The other marks of the open say where the time
 * went. Each switch waits for its board to finish loading, and a short pause, before the next.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Run as Switch run
 *   participant Page as The app's page
 *   participant Core as The core
 *   Run->>Page: arm: the next press is the request
 *   Run->>Page: press the board's row in the navigation panel
 *   Page->>Core: stop following the old board, follow the new one
 *   Core-->>Page: board.snapshot
 *   Page->>Page: first blocks on the scene, first frame drawn (mark)
 *   Run->>Page: read the marks against the press
 * ```
 */
import { join } from "@std/path";
import { fieldsOf, nullable, number, read } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import type { RunningApp } from "./appProcess.ts";
import { appState, boardBlocks } from "./everydaySteps.ts";
import { type PageDriver, pause, waitFor } from "./pageDriver.ts";
import type { StepRecorder } from "./runReport.ts";
import type { ScratchLayout } from "./scratchFolders.ts";
import {
  MEASURED_SWITCHES,
  SWITCH_BLOCKS,
  SWITCH_BOARDS,
  switchCanvas,
  type SwitchReading,
  switchReading,
  type SwitchTiming,
  WARM_SWITCHES,
} from "./switchPlan.ts";

/**
 * How long an import of one board may take until all its blocks are in the vault.
 */
export const IMPORT_TIMEOUT_MS = 120_000;

/**
 * How long a switch may take to draw its board before the run gives up on it.
 */
export const SWITCH_TIMEOUT_MS = 10_000;

/**
 * How long the run waits after a board finished loading before the next switch, as a person
 * looks at the board before choosing another.
 */
export const SETTLE_MS = 400;

/**
 * The role of a board's row in the navigation panel, which is docked at the window's start: since
 * the board's island moved the switching to it (ADR-0462), a person picks the board there, and the
 * island's path pill only takes the keyboard to its search.
 */
const MENU_ROW = '[role="treeitem"]';

/**
 * One board switched between: its id and its name.
 */
export interface SwitchBoard {
  readonly id: string;
  readonly name: string;
}

/**
 * The script that arms the page's clock: the next press and release of the pointer are kept
 * on `globalThis.notoriousSwitchProbe`, read in the capture phase so nothing the page does first
 * moves them.
 */
export const ARM_SCRIPT = `(() => {
  const armed = { down: null, up: null };
  globalThis.notoriousSwitchProbe = armed;
  addEventListener("pointerdown", (event) => { armed.down = event.timeStamp; },
    { capture: true, once: true });
  addEventListener("pointerup", (event) => { armed.up = event.timeStamp; },
    { capture: true, once: true });
  return true;
})()`;

/**
 * The script that reads one switch to the board `board`: null until the page has drawn its first
 * frame since the press, then the time to that frame and to each step marked after the press.
 * The clock starts at the release, which is when a menu chooses; a page that began the open
 * before the release (a menu that chooses on the press) is read from the press instead.
 */
export function readScript(board: string): string {
  // The board's id goes in as JSON text, so an id is only ever a string the script compares.
  return `(() => {
    const armed = globalThis.notoriousSwitchProbe;
    if (armed === undefined || armed === null || armed.down === null || armed.up === null) {
      return null;
    }
    const mark = (step) =>
      performance.getEntriesByName("notorious.board.open." + step, "mark").at(-1) ?? null;
    const frame = mark("first.frame");
    if (frame === null || frame.detail !== ${JSON.stringify(board)}) return null;
    if (frame.startTime < armed.down) return null;
    const begin = mark("begin");
    const start = begin !== null && begin.startTime >= armed.down && begin.startTime < armed.up
      ? armed.down
      : armed.up;
    const at = (step) => {
      const found = mark(step);
      return found === null || found.startTime < armed.down ? null : found.startTime - start;
    };
    return {
      firstFrame: frame.startTime - start,
      begin: at("begin"),
      scene: at("scene"),
      snapshot: at("snapshot"),
      firstBlocks: at("first.blocks"),
      loaded: at("loaded"),
    };
  })()`;
}

/**
 * A time the page answered, in milliseconds from the press.
 */
const TIME = number({ min: -60_000, max: 3_600_000 });

/**
 * One switch as the page answers it.
 */
const SWITCH_TIMING = fieldsOf({
  firstFrame: TIME,
  begin: nullable(TIME),
  scene: nullable(TIME),
  snapshot: nullable(TIME),
  firstBlocks: nullable(TIME),
  loaded: nullable(TIME),
});

/**
 * Reads the switch to `board` once the page has drawn it, or null before.
 */
async function readSwitch(page: PageDriver, board: string): Promise<SwitchTiming | null> {
  const found = await page.evaluate(readScript(board));
  return found === null ? null : read(SWITCH_TIMING, found, "the switch's marks");
}

/**
 * Imports the board named `name` from a JSON Canvas file written into the scratch profile, which
 * makes a board of its own and opens it, and answers it once the vault holds all its blocks.
 */
export async function importSwitchBoard(
  page: PageDriver,
  layout: ScratchLayout,
  name: string,
  index: number,
): Promise<SwitchBoard> {
  const file = join(layout.home, "Documents", `${name}.canvas`);
  await Deno.writeTextFile(file, switchCanvas(index));
  await page.chooseFiles("#board-import", [file]);
  const id = await waitFor(`the board "${name}" on screen`, async () => {
    const state = await appState(page);
    const shown = state.vault?.board ?? null;
    const named = state.entries.find((entry) => entry.kind === "board" && entry.name === name);
    return named !== undefined && named.documentId === shown ? shown : null;
  }, IMPORT_TIMEOUT_MS);
  await waitFor(`all ${SWITCH_BLOCKS} blocks of "${name}"`, async () => {
    const count = (await boardBlocks(page, id)).length;
    return count === SWITCH_BLOCKS ? true : null;
  }, IMPORT_TIMEOUT_MS);
  return { id, name };
}

/**
 * Switches to `board` from the navigation panel as a person does, and answers how long it took, once
 * its board has loaded whole. Throws a `TimeoutError` when the board is not drawn in time.
 */
export async function switchTo(page: PageDriver, board: SwitchBoard): Promise<SwitchTiming> {
  const row = await waitFor(
    `"${board.name}" in the navigation panel`,
    () => page.elementCenter(MENU_ROW, board.name),
  );
  await page.evaluate(ARM_SCRIPT);
  await page.click(row);
  const drawn = await waitFor(
    `the first frame of "${board.name}"`,
    () => readSwitch(page, board.id),
    SWITCH_TIMEOUT_MS,
  );
  const whole = await waitFor(
    `every block of "${board.name}" on the board`,
    async () => {
      const timing = await readSwitch(page, board.id);
      return timing === null || timing.loaded === null ? null : timing;
    },
    SWITCH_TIMEOUT_MS,
  );
  await pause(SETTLE_MS);
  return { ...drawn, loaded: whole.loaded };
}

/**
 * Imports the two boards and switches between them, `WARM_SWITCHES` first and then
 * `MEASURED_SWITCHES` read, and answers the reading. A switch that fails stops the run.
 */
export async function measureSwitches(
  app: RunningApp,
  layout: ScratchLayout,
  recorder: StepRecorder,
): Promise<SwitchReading> {
  const page = app.page;
  const boards: SwitchBoard[] = [];
  for (const [index, name] of SWITCH_BOARDS.entries()) {
    boards.push(
      await recorder.step(
        `import "${name}", ${SWITCH_BLOCKS} blocks`,
        () => importSwitchBoard(page, layout, name, index),
      ),
    );
  }
  // The second board is on screen, so the first switch goes to the first.
  const order = (count: number) => boards[count % boards.length];
  await recorder.step(`switch ${WARM_SWITCHES} times to warm up`, async () => {
    for (let count = 0; count < WARM_SWITCHES; count++) {
      const board = order(count);
      if (board !== undefined) await switchTo(page, board);
    }
  });
  const timings = await recorder.step(`switch ${MEASURED_SWITCHES} times, each read`, async () => {
    const read: SwitchTiming[] = [];
    for (let count = 0; count < MEASURED_SWITCHES; count++) {
      const board = order(WARM_SWITCHES + count);
      if (board !== undefined) read.push(await switchTo(page, board));
    }
    return read;
  });
  if (timings.length !== MEASURED_SWITCHES) {
    throw new InvalidOperationError({ message: "a board to switch to was not imported" });
  }
  return switchReading(timings);
}
