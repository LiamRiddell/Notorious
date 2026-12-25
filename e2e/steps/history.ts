/**
 * @module
 * The steps about opening a board's History panel from the board menu (#3999), with the pointer and
 * with the keyboard, and about how its row reads while History is on and while it is off. What a person
 * does with an earlier version is in `lookingBack.ts`.
 */
import { assertEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { type MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import { press, wait } from "../../tools/launchMedia/shotKit.ts";
import { numberAt, type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * The most arrow presses a walk down one menu takes: more than the rows of the longest.
 */
const MOST_ROWS = 20;

/**
 * Opens the board menu with the pointer and Board beside it.
 */
async function openBoardRows(page: MediaPage): Promise<void> {
  await press(page, page.getByRole("button", { name: "Board menu", exact: true }));
  await press(page, page.getByRole("menuitem", { name: "Board", exact: true }));
  await wait(400);
}

/**
 * Chooses Board, then History in the board menu with the pointer.
 */
export async function chooseHistory(page: MediaPage): Promise<void> {
  await openBoardRows(page);
  await press(page, page.getByRole("menuitem", { name: "History", exact: true }));
}

/**
 * The label of the menu row that has the keyboard, or an empty word.
 */
function focusedRow(page: MediaPage): Promise<string> {
  return page.evaluate<string>(
    "document.activeElement?.closest('[role^=menuitem]')?.querySelector('.nui-menu__text')?.textContent?.trim() ?? ''",
  );
}

/**
 * Presses the down arrow until the row `label` has the keyboard, and fails when it never does.
 */
async function walkTo(page: MediaPage, label: string): Promise<void> {
  for (let step = 0; step < MOST_ROWS && await focusedRow(page) !== label; step++) {
    await page.keyboard.press("ArrowDown");
    await wait(80);
  }
  assertEquals(await focusedRow(page), label, "the arrow keys never reached the row");
}

/**
 * The words and the state of the History row in the open Board submenu.
 */
function historyRow(page: MediaPage): Promise<string> {
  return page.evaluate<string>(
    `(() => {
    const rows = [...document.querySelectorAll("[role=menu] [role=menuitem]")];
    const row = rows.find((each) => each.querySelector(".nui-menu__text")?.textContent === "History");
    if (row === undefined) return "no History row";
    const words = row.textContent.replace("History", "").trim();
    return (row.getAttribute("aria-disabled") === "true" ? "dimmed: " : "lit: ") + words;
  })()`,
  );
}

/**
 * What is wrong with where the open Board submenu lies, or an empty word when each row's icon and
 * words are on top inside the board's own area, clear of the side panel.
 */
function boardRowsHidden(page: MediaPage): Promise<string> {
  return page.evaluate<string>(
    `(() => {
    const menu = document.querySelectorAll("[role=menu]")[1];
    const board = document.querySelector(".nui-canvas")?.getBoundingClientRect();
    if (menu === undefined || board === undefined) return "the Board submenu is not open";
    const box = menu.getBoundingClientRect();
    if (box.left < board.left || box.right > board.right) {
      return "the Board submenu runs from " + Math.round(box.left) + " to " + Math.round(box.right) +
        " and the board from " + Math.round(board.left) + " to " + Math.round(board.right);
    }
    for (const part of menu.querySelectorAll("svg, .nui-menu__text")) {
      const place = part.getBoundingClientRect();
      const top = document.elementFromPoint(place.left + 1, place.top + place.height / 2);
      if (top === null || !menu.contains(top)) return "a row of the Board submenu is covered";
    }
    return "";
  })()`,
  );
}

/**
 * Whether the sidebar beside the board is open, as its own button says.
 */
const SIDEBAR_OPEN =
  "document.querySelector('[aria-label=\"Navigation\"]')?.getAttribute('aria-expanded') === 'true'";

/**
 * Adds to `steps` the ways a person opens the History panel from the board menu.
 */
function openingSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a board {string} with changes is open in a window {int} wide, the side panel open",
    async (world, args) => {
      await world.makeBoard(textAt(args, 0));
      const sticky = { kind: "sticky", y: 0, w: 200, h: 200 };
      for (const [x, text] of ["Book the hotel", "Call the bank"].entries()) {
        const block = { id: world.newBlockId(), ...sticky, x: x * 260, text };
        await world.sets([{ command: "board.block.add", input: { block } }]);
      }
      const { page } = world.person;
      // A board's name is short here on purpose: the menu opens beside it, so a long one would leave a
      // submenu that is too wide more room than most boards have.
      await page.setViewportSize({ width: numberAt(args, 1), height: 800 });
      if (!await page.evaluate<boolean>(SIDEBAR_OPEN)) {
        await press(page, page.getByRole("button", { name: "Navigation", exact: true }));
      }
      await wait(900);
    },
  );
  steps.defineStep("I choose Board, then History in the board menu", async (world) => {
    await chooseHistory(world.person.page);
  });
  steps.defineStep(
    "I reach History in the board menu with the arrow keys and press Enter",
    async ({ person: { page } }) => {
      await page.evaluate("document.getElementById('board-island-path')?.focus()");
      await page.keyboard.press("Shift+F10");
      await wait(500);
      await walkTo(page, "Board");
      await page.keyboard.press("ArrowRight");
      await wait(400);
      await walkTo(page, "History");
      await page.keyboard.press("Enter");
    },
  );
  steps.defineStep("the History panel lists the board's changes", async ({ person: { page } }) => {
    const rows = page.locator("[data-board-side-panel] [role=option]");
    await eventually(
      async () => await rows.count() > 1,
      "the changes being listed",
      undefined,
      250,
    );
  });
}

/**
 * Adds to `steps` how the History row in the board menu reads, with History on and off.
 */
function rowSteps(steps: StepTable<World>): void {
  steps.defineStep("History is off in Settings, Labs", async ({ person }) => {
    await person.opensSettings("Labs");
    const { page } = person;
    // The switch is below the fold, and a click scrolls to it, as a person does. It shows what the core
    // answered, so a person who sees it off knows that History is.
    await page.getByRole("switch", { name: "History", exact: true }).click();
    await page.locator("role=switch[name='History's][checked=false]").waitFor({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Board menu", exact: true }).waitFor({
      timeout: 15_000,
    });
    await wait(800);
  });
  steps.defineStep("I open Board in the board menu", async (world) => {
    await openBoardRows(world.person.page);
  });
  steps.defineStep("History is dimmed and says {string}", async (world, args) => {
    assertEquals(await historyRow(world.person.page), `dimmed: ${textAt(args, 0)}`);
  });
  steps.defineStep("History has nothing written under it", async (world) => {
    assertEquals(await historyRow(world.person.page), "lit: ");
  });
  steps.defineStep("the Board rows lie whole, clear of the side panel", async (world) => {
    assertEquals(await boardRowsHidden(world.person.page), "");
  });
}

/**
 * Adds to `steps` everything about the History row and the panel it opens.
 */
export function historySteps(steps: StepTable<World>): void {
  openingSteps(steps);
  rowSteps(steps);
}
