/**
 * @module
 * Home's keyboard (design 4.2.4, #1732), in both themes: Tab reaching each board card and Enter
 * opening it (#3923); Left, Right, Home and End along the start
 * row; Left, Right, Up and Down across the board cards, a column kept from row to row; S, F2 and
 * Delete on a board run the menu row that shows that key, Ctrl+Enter opens it in a new window, and
 * none of them runs while a name is being written.
 */
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { ArgumentError } from "@notorious/validation/errors";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};

/**
 * Twenty boards, so the grid has several rows whatever its width.
 */
const BOARDS: readonly TreeEntry[] = Array.from({ length: 20 }, (_value, at) => ({
  id: `b${at}@1`,
  kind: "board" as const,
  name: `Board ${String(at).padStart(2, "0")}`,
  parent: PROJECT.id,
  index: at,
  documentId: `01JB8Q50000000000000${String(at).padStart(6, "0")}`,
}));

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VZT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [PROJECT, ...BOARDS],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};

/**
 * What the story's actions were asked to do, newest last.
 */
const ASKED: string[] = [];

/**
 * The board whose removal is refused.
 */
const REFUSED = "b9@1";

const meta: StoryMeta<Record<string, never>> = {
  title: "App/HomeKeyboard",
  render: () => (
    <div style={{ width: "min(100%, 1100px)", height: 720 }}>
      <VaultHome
        app={APP}
        actions={{
          createProject: () => Promise.resolve(null),
          createBoard: async () => {},
          rename: async () => {},
          remove: (id) => {
            ASKED.push(`remove ${id}`);
            // One board cannot be removed, as a vault that moved while Home was open refuses it.
            return id === REFUSED
              ? Promise.reject(
                new ArgumentError({ message: "that board is no longer in the vault" }),
              )
              : Promise.resolve(null);
          },
          restore: async () => {},
          openBoard: (entry) => {
            ASKED.push(`open ${entry.id}`);
          },
          closeVault: () => {},
          setStar: (id, starred) => {
            ASKED.push(`star ${id} ${starred}`);
            return Promise.resolve();
          },
          openBoardInWindow: (entry) => {
            ASKED.push(`window ${entry.id}`);
            return Promise.resolve();
          },
          copyBoardLink: (entry) => {
            ASKED.push(`link ${entry.id}`);
            return Promise.resolve(`notorious://boards/${entry.documentId}`);
          },
        }}
      />
    </div>
  ),
  args: {},
};

export default meta;

/**
 * Presses a key on the part that has the keyboard, as the page receives it.
 */
function press(page: Document, key: string, ctrlKey = false): void {
  const target = page.activeElement ?? page.body;
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }),
  );
}

/**
 * Waits for the page to draw what a key asked for.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 150));
}

/**
 * The id of the entry the keyboard is on, or null when it is on no card.
 */
function entryOn(page: Document): string | null {
  return page.activeElement?.closest("[data-entry]")?.getAttribute("data-entry") ?? null;
}

/**
 * The first control of the card for `entry`: its name's link, which is the card's Tab stop.
 */
function controlOf(root: HTMLElement, entry: string): HTMLElement {
  const card = expectDefined(
    root.querySelector<HTMLElement>(`[data-entry="${entry}"]`) ?? undefined,
    `the card for ${entry}`,
  );
  return card.querySelector<HTMLElement>("a[href], button") ?? card;
}

/**
 * Left and Right step along the start row and Home and End go to its ends.
 */
export const StartRowKeys: Story<Record<string, never>> = {
  name: "Left, Right, Home and End move along the start row",
  play: (context) => {
    const page = context.canvasElement.ownerDocument;
    const cards = [
      ...context.canvasElement.querySelectorAll<HTMLElement>("[data-start-row] [role='listitem']"),
    ];
    expectTrue(cards.length >= 3, "the starting points");
    const first = cards[0]?.querySelector<HTMLElement>("button");
    first?.focus();
    const where = () => cards.findIndex((card) => card.contains(page.activeElement));
    expectEqual(where(), 0, "on the first card");
    press(page, "ArrowRight");
    expectEqual(where(), 1, "Right is the next card");
    press(page, "End");
    expectEqual(where(), cards.length - 1, "End is the last card");
    press(page, "ArrowRight");
    expectEqual(where(), cards.length - 1, "Right stops at the last card");
    press(page, "ArrowLeft");
    expectEqual(where(), cards.length - 2, "Left is the card before");
    press(page, "Home");
    expectEqual(where(), 0, "Home is the first card");
    return Promise.resolve();
  },
};

/**
 * In a window too narrow for the whole start row, the keyboard reaching the last card scrolls it
 * fully into the row, so its focus ring is not cut by the row (#3503): the browser leaves a card
 * that is partly shown where it is.
 */
export const StartRowKeepsFocusedCardInView: Story<Record<string, never>> = {
  name: "The focused end card of the start row is scrolled fully in",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const frame = context.canvasElement.firstElementChild;
    if (frame instanceof HTMLElement) frame.style.width = "560px";
    await settle();
    const row = expectDefined(
      context.canvasElement.querySelector<HTMLElement>("[data-start-row]") ?? undefined,
      "the start row",
    );
    expectTrue(row.scrollWidth > row.clientWidth, "the row overflows at this width");
    const cards = [...row.querySelectorAll<HTMLElement>("[role='listitem']")];
    const last = expectDefined(cards[cards.length - 1], "the last card");
    // A card that already shows does not move the row.
    cards[0]?.querySelector<HTMLElement>("button")?.focus();
    await settle();
    expectEqual(row.scrollLeft, 0, "a card already shown leaves the row where it is");
    // The scroll is at once, so the row has moved by the time focus returns.
    last.querySelector<HTMLElement>("button")?.focus();
    expectEqual(page.activeElement, last.querySelector("button"), "the last card has focus");
    const shown = row.getBoundingClientRect();
    const card = last.getBoundingClientRect();
    expectTrue(card.right <= shown.right, "the card's end is inside the row");
    expectTrue(card.left >= shown.left, "the card's start is inside the row");
  },
};

/**
 * Right and Left step across the cards, Down keeps the column, Up and Home and End go where they say.
 */
export const GridKeys: Story<Record<string, never>> = {
  name: "Arrows step across the board cards and keep the column from row to row",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const root = context.canvasElement;
    const ids = BOARDS.map((board) => board.id);
    controlOf(root, "b0@1").focus();
    expectEqual(entryOn(page), "b0@1", "on the first board");
    press(page, "ArrowRight");
    expectEqual(entryOn(page), "b1@1", "Right is the next card");
    press(page, "ArrowLeft");
    expectEqual(entryOn(page), "b0@1", "Left is the card before");
    // The columns follow the width; read them from where the cards sit.
    const top = root.querySelector(`[data-entry="b0@1"]`)?.getBoundingClientRect().top;
    const across = ids.findIndex((id) =>
      root.querySelector(`[data-entry="${id}"]`)?.getBoundingClientRect().top !== top
    );
    expectTrue(across > 0, "the grid has more than one row");
    press(page, "ArrowDown");
    await settle();
    expectEqual(entryOn(page), ids[across], "Down is the card under it, in the same column");
    press(page, "ArrowRight");
    expectEqual(entryOn(page), ids[across + 1], "Right goes on along the second row");
    press(page, "ArrowUp");
    await settle();
    expectEqual(entryOn(page), ids[1], "Up keeps the column");
    press(page, "End");
    await settle();
    expectEqual(entryOn(page), ids[ids.length - 1], "End is the last card");
    press(page, "Home");
    await settle();
    expectEqual(entryOn(page), ids[0], "Home is the first card");
    press(page, "ArrowUp");
    expectEqual(entryOn(page), ids[0], "Up from the first row stays");
  },
};

/**
 * S stars the board the keyboard is on and Delete removes it; neither runs in a field.
 */
export const EntryKeys: Story<Record<string, never>> = {
  name: "S stars and Delete removes the board the keyboard is on",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    ASKED.length = 0;
    controlOf(context.canvasElement, "b3@1").focus();
    press(page, "s");
    press(page, "Delete");
    await settle();
    expectEqual(ASKED[0], "star b3@1 true", "S asks to star the board");
    expectEqual(ASKED[1], "remove b3@1", "Delete asks to remove it");
    // The keyboard goes to the next board once the removal is done, so the arrows go on.
    expectEqual(entryOn(page), "b4@1", "the keyboard is on the next board after Delete");
    // A key pressed with a modifier, or in a field, is not the board's.
    const field = page.createElement("input");
    context.canvasElement.querySelector(`[data-entry="b3@1"]`)?.append(field);
    field.focus();
    press(page, "s");
    press(page, "Delete");
    field.remove();
    expectEqual(ASKED.length, 2, "typing in a field asks nothing");
  },
};

/**
 * A Delete whose removal is refused leaves the keyboard on the board it was on: it moves to the
 * neighbor only once the removal is done.
 */
export const RefusedDeleteKeepsTheKeyboard: Story<Record<string, never>> = {
  name: "A refused Delete leaves the keyboard on its board",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    ASKED.length = 0;
    controlOf(context.canvasElement, REFUSED).focus();
    press(page, "Delete");
    await settle();
    expectEqual(ASKED[0], `remove ${REFUSED}`, "Delete asks to remove it");
    expectEqual(entryOn(page), REFUSED, "the keyboard stays on the board");
  },
};

/**
 * F2 on a board opens its rename with its name in the field, as the menu's Rename does.
 */
export const RenameKey: Story<Record<string, never>> = {
  name: "F2 renames the board the keyboard is on",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    controlOf(context.canvasElement, "b5@1").focus();
    press(page, "F2");
    await settle();
    const field = page.querySelector<HTMLInputElement>("[role='dialog'] input");
    expectTrue(field instanceof HTMLInputElement, "the rename field");
    expectEqual(field?.value, "Board 05", "the field holds the board's name");
    // Escape gives the keyboard back to the board it came from.
    field?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    // The dialog leaves with its exit motion, so it is waited for, not read after a fixed pause.
    for (let tries = 0; tries < 20 && page.querySelector("[role='dialog']") !== null; tries += 1) {
      await settle();
    }
    expectEqual(page.querySelector("[role='dialog']"), null, "the rename closes");
    expectEqual(entryOn(page), "b5@1", "the keyboard is back on the board");
  },
};

/**
 * Ctrl+Enter on a board opens it in a new window (#3035), as the menu's Open in a new window row
 * does, and never in a field; plain Enter is left to the button.
 */
export const OpenInWindowKey: Story<Record<string, never>> = {
  name: "Ctrl+Enter opens the board the keyboard is on in a new window",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    ASKED.length = 0;
    controlOf(context.canvasElement, "b2@1").focus();
    press(page, "Enter");
    await settle();
    expectEqual(ASKED.length, 0, "Enter alone asks nothing of the window");
    press(page, "Enter", true);
    await settle();
    expectEqual(ASKED[0], "window b2@1", "Ctrl+Enter asks to open the board in a new window");
    const field = page.createElement("input");
    context.canvasElement.querySelector(`[data-entry="b2@1"]`)?.append(field);
    field.focus();
    press(page, "Enter", true);
    field.remove();
    expectEqual(ASKED.length, 1, "typing in a field asks nothing");
  },
};

/**
 * What Tab can reach inside `root`, in the page's order.
 */
function tabStops(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("a[href], button, input, [tabindex]")].filter(
    (element) =>
      element.tabIndex >= 0 && !(element instanceof HTMLButtonElement && element.disabled),
  );
}

/**
 * Each board card is a Tab stop of its own, ahead of its More button: its name is the link, named by
 * the board, with the card's ring on it. The arrows reach the same links (`GridKeys`), and Enter,
 * which the page leaves to the browser, opens the board: a click stands for the browser's own
 * activation of a focused link, which a script cannot press.
 */
export const CardsAreTabStops: Story<Record<string, never>> = {
  name: "Tab reaches each board card by its name, and Enter opens it",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    ASKED.length = 0;
    const card = expectDefined(
      context.canvasElement.querySelector<HTMLElement>(`[data-entry="b4@1"]`) ?? undefined,
      "the card for b4",
    );
    const stops = tabStops(card);
    expectEqual(stops.length, 2, "the card's link and its More button, nothing nested");
    const link = expectDefined(stops[0], "the card's first stop");
    expectTrue(link instanceof HTMLAnchorElement, "the first stop is the name's link");
    expectEqual(link.textContent, "Board 04", "the link is named by the board");
    expectEqual(stops[1]?.getAttribute("aria-label"), "More actions for Board 04", "More is next");
    expectEqual(link.closest("button, a[href]:not(.nui-board-card__link)"), null, "nothing nests");
    link.focus();
    expectEqual(page.activeElement, link, "the card has the keyboard");
    const ring = getComputedStyle(link, "::after").boxShadow;
    expectTrue(ring !== "none" && ring !== "", "the card draws its focus ring");
    // Enter is left to the browser, which clicks the focused link.
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    link.dispatchEvent(enter);
    expectEqual(enter.defaultPrevented, false, "the page leaves Enter to the link");
    const hash = page.location.hash;
    link.click();
    await settle();
    expectEqual(ASKED[0], "open b4@1", "activating the link opens the board");
    expectEqual(page.location.hash, hash, "the page's own address does not move");
  },
};
