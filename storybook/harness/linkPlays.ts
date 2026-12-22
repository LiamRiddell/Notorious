/// <reference lib="dom" />
/**
 * @module
 * The board link card's plays (ADR-0072, #417), on the real board with the app's card, toolbar,
 * menus, rail and picker over the fake board and its fake vault: the card at rest and selected,
 * each state, opening its board (the header's Open board, Enter; a double click zooms), its board
 * renamed, moved, deleted and restored while it is on screen, names that must stay text, making a
 * card with New sub board and Link a board, the preview painted at the middle level, a card
 * locked in place with its padlock badge and no handles that still opens its board, and the wheel
 * and a middle drag over a card's button moving the board as over the canvas (#1377).
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  doubleClickOnCanvas,
  rightClickOnCanvas,
  waitForSteadyCamera,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { LINK_CARD, LINK_DOCUMENTS } from "./linkFixtures.ts";
import { menuOpen } from "./menuPlays.ts";
import { pressFromTheKeyboard, pressHeaderAction } from "./linkHeaderPlays.ts";
import { pinOnRail, railButton, railReady } from "./railPlays.ts";
import { toolbarAtRest, toolbarControl, toolbarControls, toolbarShown } from "./toolbarPlays.ts";

/**
 * A card's element in the card layer, once it is drawn.
 */
async function cardElement(id: string): Promise<HTMLElement> {
  const find = () => document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  await waitUntil(() => find() instanceof HTMLElement, `the card of ${id}`);
  const element = find();
  expectTrue(element instanceof HTMLElement, `the card of ${id}`);
  return element;
}

/**
 * Waits until a card shows `text`.
 */
async function cardShows(id: string, text: string): Promise<HTMLElement> {
  const card = await cardElement(id);
  // The board's name and its state's words are on the board's shared header, which the scene
  // draws (#1745); the card's own name carries them for the reader, and its panels hold the rest.
  const said = () =>
    `${card.textContent ?? ""} ${
      card.querySelector("[data-link-state]")?.getAttribute("aria-label") ?? ""
    }`;
  await waitUntil(() => said().includes(text), `${id} to show ${text}`);
  return card;
}

/**
 * The card's button named `label`.
 */
function cardButton(card: HTMLElement, label: string): HTMLButtonElement {
  const button = card.querySelector(
    `button[aria-label="${CSS.escape(label)}"]`,
  );
  expectTrue(button instanceof HTMLButtonElement, `the card's ${label}`);
  return button;
}

/**
 * The messages the board said since `from`.
 */
function saidSince(state: HarnessState, from: number): string[] {
  return state.log().slice(from).flatMap((event) => event.kind === "say" ? [event.message] : []);
}

/**
 * The middle of a block on the canvas.
 */
function middleOf(state: HarnessState, id: string) {
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}

/**
 * The card at rest: the board's name for the reader, its preview painted, the card at the kit's
 * `radius-md` with the preview inside `space-2` of its edge (#1745).
 */
export async function linkCardAtRest(): Promise<void> {
  await settledHarness();
  const card = await cardShows(LINK_CARD, "Budget");
  expectSameList(
    [card.dataset["kind"]],
    ["boardLink"],
    "the view that drew the card",
  );
  expectTrue(
    card.querySelector('[data-link-preview="tiles"]') !== null,
    "the card's preview",
  );
  expectCardLook(card);
}

/**
 * The value a kit token resolves to as a length on the page.
 */
function tokenLength(token: string): string {
  const probe = document.createElement("span");
  probe.style.marginLeft = `var(--${token})`;
  document.body.append(probe);
  const value = getComputedStyle(probe).marginLeft;
  probe.remove();
  return value;
}

/**
 * The card is the kit's: `radius-md` corners and its preview `space-2` inside the edge. Computed
 * lengths ignore the camera's scale, so the check holds at any zoom.
 */
function expectCardLook(wrapper: HTMLElement): void {
  const card = wrapper.querySelector("[data-link-state]");
  expectTrue(card instanceof HTMLElement, "the card");
  if (!(card instanceof HTMLElement)) return;
  expectSameList(
    [getComputedStyle(card).borderTopLeftRadius],
    [tokenLength("radius-md")],
    "the card's corners",
  );
  const preview = card.lastElementChild;
  expectTrue(preview instanceof HTMLElement, "the card's preview box");
  if (!(preview instanceof HTMLElement)) return;
  const style = getComputedStyle(preview);
  expectSameList(
    [style.marginLeft, style.marginRight, style.marginTop, style.marginBottom],
    Array.from({ length: 4 }, () => tokenLength("space-2")),
    "the preview's inset",
  );
}

/**
 * Selecting the card mounts its instance: Open board and Change board on its toolbar and in its
 * menu. The card stays selected for the picture.
 */
export async function linkCardSelected(): Promise<void> {
  const state = await settledHarness();
  await cardShows(LINK_CARD, "Budget");
  await clickOnCanvas(state.canvas, middleOf(state, LINK_CARD));
  await animationFrames(2);
  expectSameList(
    state.kinds(),
    ["boardLink"],
    "the kinds mounted with the card selected",
  );
  const menu = state.menu();
  expectTrue(
    menu.includes("Open board") && menu.includes("Change board"),
    "the card's rows",
  );
  await waitUntil(toolbarShown, "the toolbar over the card");
  await toolbarAtRest();
  expectTrue(
    !toolbarControl("link.open-board").disabled,
    "Open board on the toolbar",
  );
  toolbarControl("link.change-board");
}

/**
 * A card in a state that cannot open: it says so, and it offers what it can.
 */
export async function linkCardInState(
  text: string,
  offers: readonly string[],
): Promise<void> {
  await settledHarness();
  const card = await cardShows(LINK_CARD, text);
  for (const label of offers) cardButton(card, label);
  // The header offers Open board only while the board can be opened.
  expectTrue(!offers.includes("Open board"), "Open board is not a card button");
}

/**
 * Restore on a deleted board's card puts the board back, and the card works again.
 */
export async function restoreBringsItBack(): Promise<void> {
  await settledHarness();
  const card = await cardShows(LINK_CARD, "This board was deleted");
  cardButton(card, "Restore").click();
  await cardShows(LINK_CARD, "Old plan");
  await waitUntil(
    () => card.querySelector('button[aria-label="Restore"]') === null,
    "Restore gone once the board is back",
  );
}

/**
 * The header's Open board, by a press and from the keyboard, opens the card's board; a single click only selects it,
 * and a double click zooms to the card as the reference whiteboard's does, opening nothing (#1918).
 */
export async function openEveryWay(): Promise<void> {
  const state = await settledHarness();
  await cardShows(LINK_CARD, "Budget");
  const from = state.log().length;
  await clickOnCanvas(state.canvas, middleOf(state, LINK_CARD));
  expectSameList(state.selection(), [LINK_CARD], "a single click selects");
  await pressHeaderAction(LINK_CARD, "open");
  await animationFrames(2);
  // The keyboard alone reaches it too: Tab to the header's Open board, then Enter.
  await pressFromTheKeyboard(LINK_CARD, "open");
  await waitUntil(
    () => saidSince(state, from).filter((message) => message === "Opened Budget").length === 2,
    "two opens, the header's and the keyboard's",
  );
  await doubleClickOnCanvas(state.canvas, middleOf(state, LINK_CARD));
  await animationFrames(4);
  expectSameList(
    saidSince(state, from).filter((message) => message === "Opened Budget"),
    ["Opened Budget", "Opened Budget"],
    "a double click opens nothing more",
  );
  expectTrue(state.edit().phase === "idle", "no edit opened on the card");
}

/**
 * The linked board renamed, deleted and restored while its card is on screen: the card follows
 * each change.
 */
export async function changedWhileShown(): Promise<void> {
  const state = await settledHarness();
  const board = LINK_DOCUMENTS.budget;
  await cardShows(LINK_CARD, "Budget");
  state.changeLinkedBoard({ document: board, name: "Budget 2026" });
  await cardShows(LINK_CARD, "Budget 2026");
  state.changeLinkedBoard({ document: board, deleted: true });
  await cardShows(LINK_CARD, "This board was deleted");
  state.changeLinkedBoard({ document: board, deleted: false });
  await cardShows(LINK_CARD, "Budget 2026");
  await waitUntil(
    () => document.querySelector('button[aria-label="Restore"]') === null,
    "the card works again",
  );
}

/**
 * Names a vault may hold are drawn as text: zero-width only as the placeholder, a direction
 * override taken out, markup as its characters, with no element made from it.
 */
export async function hostileNamesAsText(): Promise<void> {
  await settledHarness();
  await cardShows("hostile-0", "Untitled board");
  const flipped = await cardShows("hostile-1", "exe.tegdub");
  expectTrue(
    !`${flipped.textContent ?? ""}${
      flipped.querySelector("[data-link-state]")?.getAttribute("aria-label") ?? ""
    }`.includes("‮"),
    "no direction override drawn",
  );
  const markup = await cardShows("hostile-2", "<img src=x onerror=alert(1)>");
  expectTrue(
    markup.querySelector("img") === null,
    "no element made from a name",
  );
}

/**
 * Types a name into the field that has the keyboard and presses Enter, as a person does.
 */
async function typeName(text: string): Promise<void> {
  const field = document.activeElement;
  expectTrue(
    field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement,
    "a field",
  );
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field),
    "value",
  )?.set;
  setter?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  await animationFrames(2);
}

/**
 * More blocks on the rail, then New sub board: a new board and its card, selected, its name
 * ready to type; typing a name and Enter renames the new board on the card.
 */
export async function newSubBoardFromTheRail(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const before = state.blocks().length;
  // A fresh rail leaves More blocks to the More tools panel, so pin it as a person would.
  await pinOnRail("more");
  railButton("more").click();
  const row = await waitForElement(
    () => menuRow("[data-rail-flyout]", "New sub board"),
    "New sub board in More blocks",
  );
  row.click();
  await waitUntil(() => state.blocks().length === before + 1, "the new card");
  const made = expectDefined(state.blocks().at(-1), "the new card");
  expectSameList(state.selection(), [made.id], "the new card selected");
  const card = await cardShows(made.id, "");
  await waitUntil(
    () => card.querySelector("input, textarea") !== null,
    "the name ready to type",
  );
  await waitUntil(
    () => document.activeElement?.closest("[data-block]") === card,
    "its focus",
  );
  await typeName("Flights 2");
  await cardShows(made.id, "Flights 2");
}

/**
 * A row of an open menu with `label`, inside `scope`, or null.
 */
function menuRow(scope: string, label: string): HTMLElement | null {
  // The board's menu rows are menu items, the kit flyout's rows menu radio items.
  const rows = [
    ...document.querySelectorAll<HTMLElement>(`${scope} [role^="menuitem"]`),
  ];
  return rows.find((row) => row.textContent?.trim().startsWith(label) === true) ?? null;
}

/**
 * Waits for an element and answers it.
 */
async function waitForElement(
  find: () => HTMLElement | null,
  what: string,
): Promise<HTMLElement> {
  await waitUntil(() => find() !== null, what);
  return expectDefined(find() ?? undefined, what);
}

/**
 * The board's menu, Add, Link a board, which opens the picker; answers the picker.
 */
async function openThePicker(
  state: Awaited<ReturnType<typeof settledHarness>>,
): Promise<HTMLElement> {
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  // The board's menu, its Add submenu, then Link a board, which opens the picker.
  await rightClickOnCanvas(state.canvas, empty);
  await waitUntil(menuOpen, "the board's menu");
  (await waitForElement(() => menuRow("", "Add"), "Add")).click();
  (await waitForElement(() => menuRow("", "Link a board"), "Link a board"))
    .click();
  return await waitForElement(
    () => document.querySelector<HTMLElement>("[data-link-picker]"),
    "the board picker",
  );
}

/**
 * The picker opened and left open, listing the vault's boards, so its place can be measured
 * (#1697): `chrome-inset` in from the board's sides, `chrome-gap` under the top islands.
 */
export async function linkPickerLeftOpen(): Promise<void> {
  const state = await settledHarness();
  const picker = await openThePicker(state);
  await waitUntil(
    () => picker.querySelectorAll('[role="option"]').length > 0,
    "the picker's boards",
  );
}

/**
 * The board's menu, Add, Link a board: the picker lists the boards but this one; choosing
 * Budget puts its card where the menu opened.
 */
export async function linkABoardFromTheMenu(): Promise<void> {
  const state = await settledHarness();
  const before = state.blocks().length;
  const picker = await openThePicker(state);
  // The picker lists the vault's boards, this one left out; Budget is chosen.
  const options = () => [...picker.querySelectorAll<HTMLElement>('[role="option"]')];
  await waitUntil(() => options().length > 0, "the picker's boards");
  const names = options().map((option) => option.textContent ?? "");
  expectTrue(
    !names.some((name) => name.includes("Planning")),
    "this board is never offered",
  );
  const budget = expectDefined(
    options().find((option) => option.textContent?.includes("Budget")),
    "Budget",
  );
  budget.click();
  await waitUntil(
    () => state.blocks().length === before + 1,
    "the linked card",
  );
  const made = expectDefined(state.blocks().at(-1), "the linked card");
  expectSameList(
    [made.target ?? ""],
    [LINK_DOCUMENTS.budget],
    "the card's board",
  );
  await cardShows(made.id, "Budget");
  await waitUntil(
    () => document.querySelector("[data-link-picker]") === null,
    "the picker closed",
  );
}

/**
 * At 30% the scene draws the card itself: its name and its preview, painted into a texture.
 */
export async function previewAtTheMiddleLevel(): Promise<void> {
  const state = await settledHarness();
  expectTrue(!state.kitCardsDrawn(), "the scene draws the card at 30%");
  await waitUntil(() => state.picturesPainted() >= 1, "the preview painted");
}

/**
 * A card locked in place (#136, ADR-0078) is drawn as every kind's: a click selects it with no
 * handles and its padlock badge, its toolbar shows Unlock alone, and the header's Open board
 * still opens its board, which changes nothing on this one.
 */
export async function lockedLinkCard(): Promise<void> {
  const state = await settledHarness();
  await cardShows(LINK_CARD, "Budget");
  await clickOnCanvas(state.canvas, middleOf(state, LINK_CARD));
  await animationFrames(2);
  expectSameList(
    state.selection(),
    [LINK_CARD],
    "a click selects the locked card",
  );
  // The locked card shows a padlock badge and no handles, and its bar offers Unlock alone.
  const block = expectDefined(state.block(LINK_CARD), "the card");
  await waitUntil(
    () =>
      (state.overlay()?.badges ?? []).some((badge) => badge.x === block.x && badge.y === block.y),
    "the card's padlock badge",
  );
  expectTrue(
    state.overlay()?.handles.length === 0,
    "no handles on a locked card",
  );
  await waitUntil(toolbarShown, "the toolbar over the card");
  await waitUntil(
    () =>
      toolbarControls().includes("unlock.unlock") &&
      !toolbarControls().includes("lock.lock"),
    "the toolbar showing Unlock alone",
  );
  const from = state.log().length;
  await pressHeaderAction(LINK_CARD, "open");
  await waitUntil(
    () => saidSince(state, from).includes("Opened Budget"),
    "the board opened",
  );
  expectTrue(state.edit().phase === "idle", "no edit opened on the card");
}

/**
 * Sends one pointer event of the mouse's middle button on `target`, `dx` pixels across from the
 * middle of `over`, in client pixels.
 */
function middleButton(
  target: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  over: Element,
  dx = 0,
): void {
  const box = over.getBoundingClientRect();
  target.dispatchEvent(
    new PointerEvent(type, {
      clientX: box.left + box.width / 2 + dx,
      clientY: box.top + box.height / 2,
      button: type === "pointermove" ? -1 : 1,
      buttons: type === "pointerup" ? 0 : 4,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
}

/**
 * Over a card's own button, a mouse notch scrolls the board down and a middle drag pans it, as
 * over the canvas; neither opens the linked board.
 */
export async function wheelOverOpenMovesTheBoard(): Promise<void> {
  const state = await settledHarness();
  const card = await cardShows(LINK_CARD, "Board not found");
  const open = cardButton(card, "Change board");
  const from = state.log().length;
  const before = await waitForSteadyCamera(() => state.camera());
  const box = open.getBoundingClientRect();
  open.dispatchEvent(
    new WheelEvent("wheel", {
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
      deltaY: 100,
      deltaMode: 0,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
  const scrolled = await waitForSteadyCamera(() => state.camera());
  expectTrue(
    scrolled.y > before.y,
    `the wheel over Open scrolls the board (${scrolled.y})`,
  );
  // The press lands on the arrow; the board takes the pointer from there, so the moves and the
  // release reach the canvas, as a captured pointer's do.
  middleButton(open, "pointerdown", open);
  for (let step = 1; step <= 6; step++) {
    middleButton(state.canvas, "pointermove", open, -20 * step);
    await animationFrames(1);
  }
  middleButton(state.canvas, "pointerup", open, -120);
  const panned = await waitForSteadyCamera(() => state.camera());
  expectTrue(
    panned.x > scrolled.x,
    `a middle drag over Open pans the board (${panned.x})`,
  );
  const opened = saidSince(state, from).filter((message) => message.startsWith("Opened"));
  expectSameList(opened, [], "the board not opened by either");
}
