/// <reference lib="dom" />
/**
 * @module
 * Link cards (#181, ADR-0120) on the small board, in both themes:
 * - A lone web address pasted on the empty board makes a link card there, holding the address with
 *   its host in lower case and showing its site, selected.
 * - Its open button asks before its site opens, then opens it (kept by the harness).
 * - Link to with the field left blank is refused: a link card keeps its address.
 */
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { revealEmptyBoard, settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas, hoverOnCanvas, pressKey } from "./gestures.ts";
import { LINK_DOCUMENTS } from "./linkFixtures.ts";
import type { HarnessState } from "./harnessState.ts";
import { expectKitType } from "./kitSurfaceChecks.ts";

/**
 * Pastes `text` from the play's own clipboard on the canvas, as Ctrl+V does; answers whether the
 * board took it.
 */
export async function pasteText(
  state: HarnessState,
  text: string,
): Promise<boolean> {
  const data = new DataTransfer();
  data.setData("text/plain", text);
  const event = new ClipboardEvent("paste", {
    clipboardData: data,
    bubbles: true,
    cancelable: true,
  });
  state.canvas.dispatchEvent(event);
  await animationFrames(2);
  return event.defaultPrevented;
}

/**
 * The link cards on the board.
 */
function linkCards(state: HarnessState): string[] {
  return state.blocks()
    .filter((block) => blockDefinition(block.kind)?.fields.linkCard === true)
    .map((block) => block.id);
}

/**
 * Paste an address, see its card, open it from the card's open button after the site's question.
 */
export async function pasteAndOpen(): Promise<void> {
  const state = await settledHarness();
  const screen = expectDefined(
    state.emptyPoint() ?? await revealEmptyBoard(state),
    "room",
  );
  await hoverOnCanvas(state.canvas, screen);
  expectTrue(
    await pasteText(state, "  https://Example.com/plan  "),
    "the board took the paste",
  );
  await waitUntil(() => linkCards(state).length === 1, "a link card pasted");
  const id = expectDefined(linkCards(state)[0], "the card");
  expectEqual(state.block(id)?.href, "https://example.com/plan", "its address");
  expectEqual(state.block(id)?.title, "", "no title until one is given");
  expectSameList(state.selection(), [id], "the card selected");
  // Close up, the kit's card shows its site, and nothing in it takes the pointer.
  await waitUntil(
    () => document.querySelector("[data-link-card]") !== null,
    "the card drawn",
  );
  const card = expectDefined(
    document.querySelector("[data-link-card]") ?? undefined,
    "the card",
  );
  expectTrue(
    card.textContent?.includes("example.com") === true,
    "its site shown",
  );
  // Only its open button takes the pointer; a press anywhere else reaches the board.
  expectEqual(getComputedStyle(card).pointerEvents, "none", "the card takes no pointer");
  // The card's open button asks before the site opens, and Open opens it; a double click only
  // zooms to the card, as the reference whiteboard's does.
  const middle = expectDefined(state.blockOnScreen(id), "the card on screen");
  await doubleClickOnCanvas(state.canvas, middle);
  await animationFrames(4);
  expectEqual(document.querySelector("[data-link-address]"), null, "a double click opens nothing");
  expectDefined(
    card.querySelector<HTMLElement>("[data-link-open]") ?? undefined,
    "the open button",
  ).click();
  await waitUntil(
    () => document.querySelector("[data-link-address]") !== null,
    "the question",
  );
  // The address is mono text at the kit's 14/24, not body size in DM Mono (#1180).
  const address = expectDefined(
    document.querySelector("[data-link-address]") ?? undefined,
    "the address",
  );
  expectKitType(address, "text-mono", "the address");
  const open = [...document.querySelectorAll("button")].find((button) =>
    button.textContent === "Open"
  );
  expectDefined(open, "the Open button").click();
  await waitUntil(() => state.openedLinks().length === 1, "the link opened");
  expectSameList(state.openedLinks(), ["https://example.com/plan"], "opened");
  keepsItsAddress(state, id);
}

/**
 * Unlinking a link card, as Link to with a blank field does, is refused: it keeps its address.
 */
function keepsItsAddress(state: HarnessState, id: string): void {
  const unlinked = state.remote([{
    command: "board.block.link",
    input: { ids: [id], href: null },
  }]);
  expectTrue(!unlinked, "unlinking the card refused");
  expectEqual(
    state.block(id)?.href,
    "https://example.com/plan",
    "the address kept",
  );
}

/**
 * A board link made by pasting `address` on the board, as Ctrl+V does: the new card, or null when
 * the board made none.
 */
async function pastedBoardLink(address: string): Promise<string | null> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  await pasteText(state, address);
  const made = state.blocks().filter((block) =>
    blockDefinition(block.kind)?.fields.target === true && !before.has(block.id)
  );
  expectTrue(made.length <= 1, "never more than one card from one paste");
  return made[0]?.id ?? null;
}

/**
 * A board's address pasted makes one board link at the pointer, selected, which one Ctrl+Z takes
 * back; the same board's address makes the card that links to its own board, an address of a board
 * the vault does not hold the card of a board not found; a hostile address makes none (#1882).
 */
export async function pastingABoardAddressMakesABoardLink(): Promise<void> {
  const state = await settledHarness();
  const budget = await pastedBoardLink(`notorious://boards/${LINK_DOCUMENTS.budget}`);
  const card = expectDefined(budget ?? undefined, "the board link");
  expectSameList(state.selection(), [card], "the new card selected");
  // The fake board keeps no target on its blocks: the board link's own plan tests hold the target.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block(card) === undefined, "one Ctrl+Z took the card back");
  expectDefined(
    (await pastedBoardLink(`notorious://boards/${LINK_DOCUMENTS.planning}`)) ?? undefined,
    "the card for this board",
  );
  expectDefined(
    (await pastedBoardLink(`notorious://boards/${LINK_DOCUMENTS.elsewhere}`)) ?? undefined,
    "the card for a board not in the vault",
  );
  for (const hostile of HOSTILE_ADDRESSES) {
    expectEqual(await pastedBoardLink(hostile), null, `no card from ${hostile.slice(0, 40)}`);
  }
}

/**
 * Addresses dressed as a board link that make no board link: a look-alike letter, a prototype name,
 * a scheme that is not ours and an address 100,000 characters long.
 */
const HOSTILE_ADDRESSES: readonly string[] = [
  `notorious://boards/${LINK_DOCUMENTS.budget.slice(0, -1)}О`,
  "notorious://boards/__proto__",
  `javascript:notorious://boards/${LINK_DOCUMENTS.budget}`,
  `file:///notorious://boards/${LINK_DOCUMENTS.budget}`,
  `notorious://boards/${"0".repeat(100_000)}`,
];
