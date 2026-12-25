/**
 * @module
 * The checks of `deno task board:check`: what a person does on a board, done on the real page, and
 * what must be on screen afterwards. A sticky made with the Sticky note tool takes typing and opens
 * its editor from Enter, F2 and a double press (#3856); each Export as row of the Board menu opens
 * the export dialog on its own format (#3855); and the tool rail's Undo is the person's own, so it
 * leaves an agent turn alone and the turn's own Undo takes the turn (#3857, ADR-0653). A flyout row,
 * a select, a menu row and a sidebar row each answer the pointer and the press, and a dialog's footer
 * is one type (#4181, ADR-0692). Each check opens a fresh demo vault, and one that fails keeps a
 * picture of the page.
 *
 * ```mermaid
 * flowchart LR
 *   Open["a fresh demo vault, the sprint board"] --> Do["make a sticky, open Export as, ask the agent"]
 *   Do --> Press["type, Enter, F2, double press, Undo"]
 *   Press --> Read["read the editor, the sticky's words, the dialog's format, the turn row, the frames"]
 * ```
 */
import { join } from "@std/path";
import { groupTheIdeas, waitForRow } from "../chatChecks/checks.ts";
import { HERO_BOARD_NAME } from "../launchMedia/demoVault.ts";
import { SPRINT_BOARD_NAME } from "../launchMedia/featureBoards.ts";
import { boxOfBlock, startFeature } from "../launchMedia/featureKit.ts";
import type { MediaPage } from "../launchMedia/playwrightLoader.ts";
import {
  openBoard,
  openShot,
  prepareChrome,
  press,
  type ShotRun,
  wait,
} from "../launchMedia/shotKit.ts";
import {
  controlFaults,
  CONTROLS,
  footerFault,
  footerLabels,
  opensExportDialog,
} from "./controlStates.ts";
import type { CheckName } from "./options.ts";

/**
 * What one check came to: whether it held and, in a sentence, what was seen.
 */
export interface CheckResult {
  readonly name: CheckName;
  readonly ok: boolean;
  readonly detail: string;
}

/**
 * A page and the evidence a check ends with.
 */
interface Opened {
  readonly page: MediaPage;
  finish(name: string): Promise<unknown>;
}

/**
 * The ids of the blocks drawn, in the order the page lists them.
 */
async function blockIds(page: MediaPage): Promise<string[]> {
  const listed = await page.evaluate<string>(
    "[...document.querySelectorAll('[data-block]')].map((each) => each.getAttribute('data-block')).join(' ')",
  );
  return listed === "" ? [] : listed.split(" ");
}

/**
 * How many blocks of `kind` are drawn.
 */
function countKind(page: MediaPage, kind: string): Promise<number> {
  return page.evaluate<number>(
    `document.querySelectorAll('[data-block][data-kind=${JSON.stringify(kind)}]').length`,
  );
}

/**
 * Waits up to ten seconds for `count` blocks of `kind` to be drawn and answers how many are.
 */
async function settledCount(page: MediaPage, kind: string, count: number): Promise<number> {
  const deadline = Date.now() + 10_000;
  let seen = await countKind(page, kind);
  while (seen !== count && Date.now() < deadline) {
    await wait(250);
    seen = await countKind(page, kind);
  }
  return seen;
}

/**
 * The words in the block `id`, or an empty word when it is not drawn.
 */
function wordsOf(page: MediaPage, id: string): Promise<string> {
  return page.evaluate<string>(
    `document.querySelector('[data-block=' + JSON.stringify(${
      JSON.stringify(id)
    }) + ']')?.textContent ?? ''`,
  );
}

/**
 * How many text editors are open on the page.
 */
function editorsOpen(page: MediaPage): Promise<number> {
  return page.evaluate<number>("document.querySelectorAll('.cm-content').length");
}

/**
 * Makes a sticky with the Sticky note tool at `at` and answers its id, or null when no block of
 * the board is new.
 */
async function makeSticky(
  page: MediaPage,
  at: { readonly x: number; readonly y: number },
): Promise<string | null> {
  const before = await blockIds(page);
  await press(page, page.getByRole("button", { name: "Sticky note", exact: true }));
  await page.mouse.move(at.x, at.y, { steps: 10 });
  await wait(150);
  await page.mouse.click(at.x, at.y);
  await wait(600);
  const made = (await blockIds(page)).filter((id) => !before.includes(id));
  return made.length === 1 ? made[0] ?? null : null;
}

/**
 * The ways a person opens the editor of a sticky that is already made.
 */
const OPENERS: readonly {
  readonly way: string;
  readonly open: (page: MediaPage, at: { x: number; y: number }) => Promise<void>;
}[] = [
  {
    way: "Enter",
    open: async (page, at) => {
      await page.mouse.click(at.x, at.y);
      await wait(300);
      await page.keyboard.press("Enter");
    },
  },
  {
    way: "F2",
    open: async (page, at) => {
      await page.mouse.click(at.x, at.y);
      await wait(300);
      await page.keyboard.press("F2");
    },
  },
  {
    way: "a double press",
    open: (page, at) => page.mouse.click(at.x, at.y, { clickCount: 2, delay: 40 }),
  },
];

/**
 * Opens the sticky `id` again each way a person does and types a marker into it, answering what
 * went wrong in words, or null when every way opened the editor and the marker landed.
 */
async function reopenWays(page: MediaPage, id: string): Promise<string | null> {
  const box = await boxOfBlock(page, id);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  for (const [index, opener] of OPENERS.entries()) {
    await opener.open(page, at);
    await wait(500);
    if ((await editorsOpen(page)) !== 1) return `${opener.way} did not open the sticky's editor`;
    await page.keyboard.type(`x${index}`, { delay: 30 });
    await wait(300);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await wait(300);
    if (!(await wordsOf(page, id)).includes(`x${index}`)) {
      return `after ${opener.way} the typed words are not in the sticky`;
    }
  }
  return null;
}

/**
 * A sticky made with the Sticky note tool takes typing at once, and Enter, F2 and a double press
 * each open its editor again, each time taking the words typed (#3856).
 */
async function checkSticky(page: MediaPage): Promise<CheckResult> {
  const id = await makeSticky(page, { x: 700, y: 760 });
  if (id === null) return fail("sticky", "the Sticky note tool made no new block");
  await page.keyboard.type("Hello", { delay: 30 });
  await wait(400);
  if (!(await wordsOf(page, id)).includes("Hello")) {
    return fail("sticky", "typing right after making the sticky put no words in it");
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await wait(300);
  const wrong = await reopenWays(page, id);
  if (wrong !== null) return fail("sticky", wrong);
  return {
    name: "sticky",
    ok: true,
    detail: "a made sticky took typing, and Enter, F2 and a double press each opened its editor",
  };
}

/**
 * A failed result.
 */
function fail(name: CheckName, detail: string): CheckResult {
  return { name, ok: false, detail };
}

/**
 * The format the open export dialog's Format control shows, or an empty word with no dialog.
 */
function dialogFormat(page: MediaPage): Promise<string> {
  return page.evaluate<string>(
    "(document.querySelector('[role=combobox]')?.textContent ?? '').trim()",
  );
}

/**
 * Opens Board, Export as and the row that starts with `row`, and answers the format the dialog
 * opened on, then closes the dialog.
 */
async function openExportAs(page: MediaPage, row: RegExp): Promise<string> {
  await press(page, page.getByRole("button", { name: "Board menu", exact: true }));
  await press(page, page.getByRole("menuitem", { name: "Board", exact: true }));
  await press(page, page.getByRole("menuitem", { name: "Export as", exact: true }));
  await press(page, page.getByRole("menuitem", { name: row }));
  await page.getByRole("combobox").waitFor({ state: "visible", timeout: 15_000 });
  await wait(300);
  const format = await dialogFormat(page);
  await page.keyboard.press("Escape");
  await page.getByRole("combobox").waitFor({ state: "hidden", timeout: 15_000 });
  await wait(300);
  return format;
}

/**
 * The Export as rows open the dialog on their own formats, with nothing selected and with a block
 * selected (#3855).
 */
async function checkExport(page: MediaPage): Promise<CheckResult> {
  const wanted: readonly (readonly [string, RegExp, RegExp])[] = [
    ["Markdown", /^Markdown/, /Markdown/],
    ["JSON Canvas", /^JSON Canvas/, /JSON Canvas/],
  ];
  for (const selected of [false, true]) {
    if (selected) {
      const box = await boxOfBlock(page, "sprint-bug");
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await wait(400);
    }
    for (const [name, row, shows] of wanted) {
      const format = await openExportAs(page, row);
      if (!shows.test(format)) {
        const how = selected ? "with a block selected" : "with nothing selected";
        return fail("export", `Export as ${name} ${how} opened the dialog on "${format}"`);
      }
    }
  }
  return {
    name: "export",
    ok: true,
    detail: "Export as Markdown and JSON Canvas each opened the dialog on its own format",
  };
}

/**
 * The tool rail's own Undo button.
 */
const RAIL_UNDO = ".nui-tool-rail__history button[id$='-undo']";

/**
 * The turn row's own Undo, named by the row so the rail's is never pressed for it.
 */
const TURN_UNDO = "[data-turn-action='undo'] button";

/**
 * After a turn grouped the ideas into three frames, the rail's Undo is the person's own: it leaves
 * the turn's frames and the turn's row as they are, and the turn's own Undo then takes the frames
 * (#3857, ADR-0542).
 */
async function checkUndo(page: MediaPage): Promise<CheckResult> {
  await groupTheIdeas(page);
  await waitForRow(page, "changed");
  const made = await countKind(page, "frame");
  if (made !== 3) return fail("undo", `the turn made ${made} frames, not 3`);
  await page.locator(RAIL_UNDO).click();
  await wait(1500);
  const row = await waitForRow(page, "changed");
  const kept = await countKind(page, "frame");
  if (row !== "changed" || kept !== 3) {
    return fail("undo", `the rail's Undo touched the turn: row ${row}, ${kept} frames`);
  }
  await page.locator(TURN_UNDO).click();
  const undone = await waitForRow(page, "undone");
  const left = await settledCount(page, "frame", 0);
  if (undone !== "undone" || left !== 0) {
    return fail("undo", `the turn's Undo left row ${undone} and ${left} frames`);
  }
  return {
    name: "undo",
    ok: true,
    detail: "the rail's Undo left the turn's 3 frames; the turn's own Undo took them",
  };
}

/**
 * Every control answers hover and press: each one's fill changes under the pointer, and its fill or
 * its scale changes again while the button is held, in both themes (#4181, ADR-0692).
 */
async function checkControlStates(page: MediaPage): Promise<CheckResult> {
  const faults = await controlFaults(page);
  if (faults.length > 0) return fail("control-states", faults.join("; "));
  return {
    name: "control-states",
    ok: true,
    detail: `${CONTROLS.join(", ")}: each answered hover and press in both themes`,
  };
}

/**
 * A dialog footer is set in one style: the export dialog's buttons share one size, line height and
 * weight (#4181, ADR-0692).
 */
async function checkDialogFooter(page: MediaPage): Promise<CheckResult> {
  await opensExportDialog(page);
  const labels = await footerLabels(page);
  const fault = footerFault(labels);
  if (fault !== null) return fail("dialog-footer", fault);
  return {
    name: "dialog-footer",
    ok: true,
    detail: `${labels.map(({ label }) => label).join(" and ")} are both ${labels[0]?.type}`,
  };
}

/**
 * Opens the page a check works on: the hero board with the chat docked for the undo, the sprint
 * board for every other.
 */
async function openFor(name: CheckName, run: ShotRun): Promise<Opened> {
  if (name !== "undo") {
    const feature = await startFeature(run, { board: SPRINT_BOARD_NAME, chat: false });
    return { page: feature.page, finish: (label) => feature.shot.finish(label) };
  }
  const shot = await openShot(run, { record: false, scale: 1 });
  await openBoard(shot.page, HERO_BOARD_NAME);
  await prepareChrome(shot.page, true);
  return { page: shot.page, finish: (label) => shot.finish(label) };
}

/**
 * The checks by name.
 */
const CHECKS: Readonly<Record<CheckName, (page: MediaPage) => Promise<CheckResult>>> = {
  sticky: checkSticky,
  export: checkExport,
  undo: checkUndo,
  "control-states": checkControlStates,
  "dialog-footer": checkDialogFooter,
};

/**
 * Runs the check `name` in a fresh window of `run` and answers what it came to; a page that fails
 * to do what a check needs is a failed check with a picture kept in `out`, never a crash.
 */
export async function runCheck(name: CheckName, run: ShotRun, out: string): Promise<CheckResult> {
  const opened = await openFor(name, run);
  try {
    return await CHECKS[name](opened.page).catch(async (error: unknown) => {
      // A page that does not do what the check needs is a failed check, with its picture kept.
      if (!(error instanceof Error)) throw error;
      await opened.page.screenshot({ path: join(out, `${name}-failed.png`) });
      const reason = error.message.split("\n")[0] ?? "";
      return fail(name, `the page did not do what the check needs: ${reason}`);
    });
  } finally {
    await opened.finish(name);
  }
}
