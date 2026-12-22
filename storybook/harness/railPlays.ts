/// <reference lib="dom" />
/**
 * @module
 * The tool rail's plays (#145), on the rail story (railStory.tsx): the rail is one Tab stop that
 * Up and Down walk, Right opens a slot's flyout, Down and Enter pick in it and the slot shows the
 * pick, Escape closes it back to the slot and then gives the keyboard to the board; a press on
 * Select while Select is in use switches to Hand and back; Escape on a slot with its flyout open
 * closes the flyout first and keeps the keyboard on the slot; the tooltip shows after 357 ms and on
 * the next button at once; Undo and Redo dim with nothing to undo or redo; and on a short window
 * the lowest tools fold into More tools, so nothing scrolls, with its tools still 44 pixels apart. Keys are dispatched on the element that
 * has focus, as the browser sends them; Enter and Space on a button then press it, as the browser
 * does for a key it did not take.
 */
import { FRAME } from "@notorious/model/blocks";
import { storeRailLayout } from "../../packages/app/src/railLayoutStore.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { RAIL_SLOTS } from "../../packages/app/src/toolSlots.ts";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { RAIL_RUNS } from "./railStory.tsx";

/**
 * The element `selector` finds on the page, or a failed check naming `what`.
 */
function pageElement(selector: string, what: string): HTMLElement {
  const found = document.querySelector(selector);
  if (!(found instanceof HTMLElement)) {
    throw new StoryCheckError(`no ${what} on the page`);
  }
  return found;
}

/**
 * What finds the rail's slot buttons: the kit's ToolRail marks each with its tool's id.
 */
const SLOT_BUTTONS = "[data-slot='tool-rail'] .nui-tool-rail__tools button[data-tool]";

/**
 * The rail's own toolbar, the panel of its slots.
 */
function railToolbar(): HTMLElement {
  return pageElement(
    "[data-slot='tool-rail'] .nui-tool-rail__tools",
    "tool rail",
  );
}

/**
 * The rail's slot buttons, in order.
 */
export function railButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>(SLOT_BUTTONS)];
}

/**
 * A slot's button on the rail.
 */
export function railButton(slot: string): HTMLButtonElement {
  const button = railButtons().find((each) => each.dataset["tool"] === slot);
  if (button === undefined) throw new StoryCheckError(`no rail slot ${slot}`);
  return button;
}

/**
 * The open flyout's menu, the kit rail's own or one drawn beside a slot, or null.
 */
export function openFlyout(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    ".nui-tool-rail__flyout[role='menu'], [data-rail-flyout] [role='menu'], " +
      "[data-rail-flyout] [data-pen-strip] [role='toolbar']",
  );
}

/**
 * The Undo and Redo panel under the rail's slots.
 */
export function historyToolbar(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    "[data-slot='tool-rail'] .nui-tool-rail__history",
  );
}

/**
 * Waits for the rail story, or the board, to draw its rail.
 */
export async function railReady(): Promise<void> {
  await waitUntil(() => railButtons().length > 0, "the tool rail");
  await animationFrames(2);
}

/**
 * Pins `slots` on the rail, after the reference whiteboard's seven a fresh rail shows, and waits
 * for each one's button. A fresh rail leaves Note, Stamp, Table, Mermaid, More blocks and the rest
 * to the More tools panel (`DEFAULT_PINNED`), so a play that presses one of them pins it first, as
 * a person does from the panel. A slot already pinned stays where it is.
 */
export async function pinOnRail(...slots: readonly string[]): Promise<void> {
  const layout = storeRailLayout(null, RAIL_SLOTS);
  for (const slot of slots) {
    if (!layout.pinned.includes(slot) && layout.pin(slot) !== null) {
      throw new StoryCheckError(`the rail could not pin ${slot}`);
    }
  }
  await waitUntil(
    () => slots.every((slot) => railButtons().some((button) => button.dataset["tool"] === slot)),
    `the rail's ${slots.join(", ")} slots`,
  );
  await animationFrames(2);
}

/**
 * Presses a key on the element that has focus, as the browser sends it: keydown on it, bubbling,
 * then, for Enter or Space on a button nobody took the key from, a click with no pointer.
 */
export async function keyOnFocus(
  key: string,
  fields: KeyboardEventInit = {},
): Promise<void> {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...fields,
  });
  target.dispatchEvent(event);
  const presses = key === "Enter" || key === " ";
  if (
    presses && !event.defaultPrevented && target instanceof HTMLButtonElement
  ) target.click();
  target.dispatchEvent(
    new KeyboardEvent("keyup", { key, bubbles: true, ...fields }),
  );
  await animationFrames(2);
}

/**
 * The slot whose button has the keyboard, or null.
 */
function focusedSlot(): string | null {
  const focused = document.activeElement;
  return focused instanceof HTMLButtonElement && railButtons().includes(focused)
    ? focused.dataset["tool"] ?? null
    : null;
}

/**
 * Right and Enter in the open Frame flyout, a grid of tiles three across with Custom first, add an
 * A4 frame at the middle of the view, as a drop of that tile would, by the one `app.board.add` and
 * with no point (#1739): the flyout closes, the board has the keyboard, and neither the tool in use
 * nor the slot's kept choice changes.
 */
async function pickA4FromFlyout(): Promise<void> {
  const tool = useBoardStore.getState().tool;
  const runs = RAIL_RUNS.length;
  // The flyout opens with the keyboard in it; Enter on a tile adds that frame, as a drop would.
  await keyOnFocus("ArrowRight");
  await keyOnFocus("Enter");
  await waitUntil(() => openFlyout() === null, "the flyout closed by the pick");
  expectEqual(RAIL_RUNS.length, runs + 1, "one command");
  expectSameList(
    [JSON.stringify(RAIL_RUNS.at(-1))],
    [JSON.stringify({ command: "app.board.add", input: { kind: "frame", variant: "a4" } })],
    "an A4 frame, added at the middle of the view",
  );
  expectEqual(useBoardStore.getState().tool, tool, "the tool in use is as it was");
  expectEqual(
    useBoardStore.getState().railChoices["frame"],
    undefined,
    "the slot keeps no choice from a drop",
  );
  expectEqual(
    railButton("frame").getAttribute("aria-label"),
    "Frame",
    "a frame preset drawn as a tile leaves the slot its own face",
  );
  expectTrue(
    document.activeElement === document.querySelector("[aria-label='Rail story board']"),
    "the board has the keyboard, for the block just added",
  );
  railButton("frame").focus();
}

/**
 * The rail by keyboard (#145's interaction test): one Tab stop; Down walks to Frame, past Text; Right opens
 * its flyout with the keyboard in it; Right and Enter add A4 in the grid, giving the board the keyboard, which
 * the next step takes back; Right and Escape close the flyout back to the slot; Escape gives the
 * keyboard to the board.
 */
export async function railByKeyboard(): Promise<void> {
  await railReady();
  const stops = railButtons().filter((button) => button.getAttribute("tabindex") === "0");
  expectEqual(stops.length, 1, "the rail is one Tab stop");
  const [stop] = stops;
  if (!(stop instanceof HTMLElement)) {
    throw new StoryCheckError("the rail's Tab stop");
  }
  stop.focus();
  expectEqual(focusedSlot(), "select", "the stop starts on Select");
  // Down walks the slots; the Tab stop follows the keyboard.
  const frameAt = railButtons().findIndex((button) => button.dataset["tool"] === FRAME.kind);
  for (let step = 0; step < frameAt; step++) await keyOnFocus("ArrowDown");
  expectEqual(
    focusedSlot(),
    "frame",
    "Down once per slot above it reaches Frame",
  );
  expectEqual(
    railButton("frame").getAttribute("tabindex"),
    "0",
    "the stop moved with it",
  );
  await keyOnFocus("ArrowRight");
  await waitUntil(
    () => openFlyout()?.contains(document.activeElement) === true,
    "the flyout",
  );
  expectEqual(
    railButton("frame").getAttribute("aria-expanded"),
    "true",
    "Frame says it is open",
  );
  await pickA4FromFlyout();
  await keyOnFocus("ArrowRight");
  await waitUntil(() => openFlyout() !== null, "the flyout again");
  await keyOnFocus("Escape");
  await waitUntil(() => openFlyout() === null, "the flyout closed by Escape");
  expectEqual(
    focusedSlot(),
    "frame",
    "Escape returns the keyboard to the slot",
  );
  await keyOnFocus("Escape");
  const board = document.querySelector("[aria-label='Rail story board']");
  expectTrue(
    document.activeElement === board,
    "Escape in the rail gives the keyboard to the board",
  );
}

/**
 * The keyboard on Frame's slot with its flyout open from a press (fiveStars 09): the first Escape
 * closes the flyout and leaves the keyboard on the slot, a held Escape's repeats move nothing, and
 * a second Escape gives the keyboard to the board.
 */
export async function escapeClosesTheFlyoutFirst(): Promise<void> {
  await railReady();
  await waitUntil(() => openFlyout() !== null, "the flyout open from a press");
  railButton("frame").focus();
  expectEqual(focusedSlot(), "frame", "the keyboard on Frame's slot");
  await keyOnFocus("Escape");
  await waitUntil(() => openFlyout() === null, "the flyout closed by the first Escape");
  expectEqual(focusedSlot(), "frame", "the first Escape leaves the keyboard on the slot");
  expectTrue(railButton("frame").getAttribute("aria-expanded") !== "true", "Frame says it is shut");
  for (let repeat = 0; repeat < 5; repeat++) await keyOnFocus("Escape", { repeat: true });
  expectEqual(focusedSlot(), "frame", "a held Escape's repeats leave the keyboard on the slot");
  await keyOnFocus("Escape");
  const board = document.querySelector("[aria-label='Rail story board']");
  expectTrue(document.activeElement === board, "the second Escape gives the board the keyboard");
}

/**
 * The icons on the page that draw the kit's dashed "unknown" square, as "data-icon" names.
 */
function unknownGlyphs(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("svg.nui-icon[data-icon='unknown']")];
}

/**
 * No glyph on the rail, with Shapes and lines on Rectangle, or in any flyout opened in turn, is the
 * kit's dashed "unknown" square (#1836, ADR-0420): the Shapes slot's face, the Pen strip's
 * Highlighter, Eraser, Precision eraser and Lasso, and every row of every other flyout. It ends
 * with the Pen strip open, as a person sees it.
 */
export async function everyRailGlyphIsReal(): Promise<void> {
  await railReady();
  const store = useBoardStore.getState();
  // Shapes and lines on Rectangle, whose face is a `glyph:` drawing the slot's button cannot draw.
  store.chooseVariant("shape", "rectangle");
  await waitUntil(
    () => railButton("shape").querySelector("svg")?.getAttribute("data-icon") === "rectangle",
    "the Shapes slot drawing Rectangle",
  );
  expectEqual(unknownGlyphs().length, 0, "no unknown glyph on the rail at rest");
  const withFlyouts = RAIL_SLOTS.filter((slot) => slot.variants.length > 0);
  expectTrue(withFlyouts.length >= 4, `the page offers ${withFlyouts.length} flyouts`);
  for (const slot of withFlyouts) {
    store.openFlyout({ slot: slot.id, focus: false });
    await waitUntil(() => openFlyout() !== null, `the ${slot.id} flyout`);
    await animationFrames(2);
    expectSameList(
      unknownGlyphs().map((glyph) =>
        glyph.closest("[data-flyout-item]")?.textContent?.trim() ?? "?"
      ),
      [],
      `no unknown glyph in the ${slot.id} flyout`,
    );
    store.openFlyout(null);
    await waitUntil(() => openFlyout() === null, `the ${slot.id} flyout closed`);
  }
  // The Pen strip's rows each draw a glyph, and it is left open.
  store.openFlyout({ slot: "stroke", focus: false });
  await waitUntil(() => openFlyout() !== null, "the Pen strip");
  const strip = expectDefined(openFlyout() ?? undefined, "the Pen strip");
  expectTrue(strip.querySelectorAll("svg.nui-icon[data-icon]").length >= 6, "the strip's glyphs");
  expectEqual(unknownGlyphs().length, 0, "no unknown glyph with the Pen strip open");
}

/**
 * A press on Select while Select is in use switches to Hand, and the next one back.
 */
export async function selectSwitchesToHand(): Promise<void> {
  await railReady();
  railButton("select").click();
  await waitUntil(
    () => useBoardStore.getState().tool === "hand",
    "the hand tool",
  );
  expectEqual(
    railButton("select").getAttribute("aria-label"),
    "Hand",
    "the slot shows Hand",
  );
  expectEqual(railButton("select").getAttribute("aria-pressed"), "true");
  railButton("select").click();
  await waitUntil(
    () => useBoardStore.getState().tool === "select",
    "back to Select",
  );
  expectEqual(railButton("select").getAttribute("aria-label"), "Select");
  // Every press ran the registered command, nothing else.
  expectTrue(
    RAIL_RUNS.every((run) => run.command === "app.tool.set"),
    "only app.tool.set ran",
  );
}

/**
 * The tooltip, its name and key, beside the rail.
 */
function tooltipText(): string | null {
  const bubble = document.querySelector("[data-rail-tooltip] [role='tooltip']");
  return bubble === null ? null : bubble.textContent;
}

/**
 * Moves the pointer onto a slot's button from where it was, as the browser reports it.
 */
function pointerOnto(slot: string, from: Element | null): void {
  const button = railButton(slot);
  from?.dispatchEvent(
    new PointerEvent("pointerout", {
      bubbles: true,
      relatedTarget: button,
      pointerType: "mouse",
    }),
  );
  button.dispatchEvent(
    new PointerEvent("pointerover", {
      bubbles: true,
      relatedTarget: from,
      pointerType: "mouse",
    }),
  );
}

/**
 * How long after `act` the page drew a tooltip naming `name`, in milliseconds. The time is read
 * when the page changed rather than when a frame poll noticed, so a busy test machine's slow
 * frames do not count against the rail.
 */
async function tooltipDelay(name: string, act: () => void): Promise<number> {
  let shownAt = Number.NaN;
  const watch = new MutationObserver(() => {
    if (Number.isNaN(shownAt) && (tooltipText() ?? "").includes(name)) {
      shownAt = performance.now();
    }
  });
  watch.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  const started = performance.now();
  try {
    act();
    await waitUntil(
      () => (tooltipText() ?? "").includes(name),
      `the ${name} tooltip`,
    );
  } finally {
    watch.disconnect();
  }
  // Never seen by the observer counts as drawn only once the poll saw it.
  return (Number.isNaN(shownAt) ? performance.now() : shownAt) - started;
}

/**
 * The pointer left the button it was on, onto nothing, as the browser reports it.
 */
function pointerOffTo(from: Element): void {
  from.dispatchEvent(
    new PointerEvent("pointerout", { bubbles: true, relatedTarget: null, pointerType: "mouse" }),
  );
}

/**
 * The tooltip's rules (design 4.6, B1), one play: a tooltip is gone one frame after the pointer
 * leaves its slot; none shows over the flyout the slot opened, nor while the pointer rests on the
 * slot with it open; and one a key opened is hidden by Escape with the keyboard staying on the
 * slot, a second Escape then giving the board the keyboard.
 */
export async function tooltipsHideAsTheyShould(): Promise<void> {
  await railReady();
  // Leaving the slot takes the tooltip out of the page within one frame.
  pointerOnto("select", null);
  await waitUntil(() => tooltipText() !== null, "the tooltip on Select");
  pointerOffTo(railButton("select"));
  await animationFrames(1);
  expectEqual(tooltipText(), null, "no tooltip one frame after the pointer left");
  // A slot that opens a flyout shows no tooltip over it, nor while the pointer rests on it.
  pointerOnto("frame", null);
  await waitUntil(() => tooltipText() !== null, "the tooltip on Frame");
  railButton("frame").click();
  await waitUntil(() => openFlyout() !== null, "the Frame flyout");
  await animationFrames(2);
  expectEqual(tooltipText(), null, "no tooltip over the flyout the slot opened");
  await new Promise((resolve) => setTimeout(resolve, 450));
  expectEqual(tooltipText(), null, "none while the pointer rests with the flyout open");
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await waitUntil(() => openFlyout() === null, "the flyout closed by a press outside");
  // A tooltip a key opened closes on Escape and the keyboard stays on its slot.
  railButton("select").focus();
  await keyOnFocus("ArrowDown");
  await waitUntil(() => tooltipText() !== null, "the tooltip the keyboard opened");
  const slot = focusedSlot();
  await keyOnFocus("Escape");
  expectEqual(tooltipText(), null, "Escape hides the tooltip");
  expectEqual(focusedSlot(), slot, "and the keyboard stays on its slot");
  await keyOnFocus("Escape");
  const board = document.querySelector("[aria-label='Rail story board']");
  expectTrue(document.activeElement === board, "the second Escape gives the board the keyboard");
}

/**
 * Hover: no tooltip before 357 ms (`duration-tooltip-delay`), the name and key after it, and the
 * next button's within 50 ms.
 */
export async function tooltipAfterHover(): Promise<void> {
  await railReady();
  // Hovering Select shows nothing at 250 ms and its name and key once 357 ms have passed.
  pointerOnto("select", null);
  await new Promise((resolve) => setTimeout(resolve, 250));
  expectEqual(tooltipText(), null, "no tooltip at 250 ms");
  await waitUntil(() => tooltipText() !== null, "the tooltip after 357 ms");
  expectTrue(
    (tooltipText() ?? "").includes("Select"),
    `the name: ${tooltipText()}`,
  );
  expectTrue((tooltipText() ?? "").includes("V"), "and its key");
  // Moving on to the next button shows its tooltip at once.
  const waited = await tooltipDelay(
    "Sticky note",
    () => pointerOnto("sticky", railButton("select")),
  );
  expectTrue(waited < 50, `the next tooltip in ${waited.toFixed(1)} ms`);
  // Leaving the rail altogether takes the tooltip away.
  railButton("sticky").dispatchEvent(
    new PointerEvent("pointerout", {
      bubbles: true,
      relatedTarget: null,
      pointerType: "mouse",
    }),
  );
  await waitUntil(
    () => tooltipText() === null,
    "the tooltip gone when the pointer leaves",
  );
}

/**
 * Waits until `flyout` has finished entering: no animation of finite length runs on it, on what it
 * holds or on what holds it. (A flyout enters from 4 px to the left at a scale of 0.96, so its box
 * is read only after.)
 */
export async function flyoutHasEntered(flyout: HTMLElement): Promise<void> {
  const entering = () =>
    document.getAnimations().some((animation) => {
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
      const near = target !== null && (flyout.contains(target) || target.contains(flyout));
      return near && animation.effect?.getComputedTiming().endTime !== Infinity &&
        animation.playState === "running";
    });
  await waitUntil(() => !entering(), "the flyout's enter to end");
  await animationFrames(2);
}

/**
 * Checks the flyout is drawn open beside its slot, 8 pixels to the rail's right, level with the
 * top of the tools island (parity/rail/common.md), and that the slot says so.
 */
async function expectFlyoutBeside(slot: string): Promise<void> {
  await railReady();
  await waitUntil(() => openFlyout() !== null, "the flyout drawn open");
  const flyout = openFlyout();
  if (flyout === null) {
    throw new StoryCheckError("the flyout closed while it was measured");
  }
  await flyoutHasEntered(flyout);
  const menu = flyout.getBoundingClientRect();
  const rail = railToolbar().getBoundingClientRect();
  expectNear(menu.left, rail.right + 8, 2, "8 pixels right of the rail");
  expectNear(menu.top, rail.top, 2, "level with the top of the tools island");
  expectEqual(railButton(slot).getAttribute("aria-expanded"), "true");
}

/**
 * The flyout drawn open beside its slot, then closed by a press outside.
 */
export async function flyoutBesideItsSlot(slot: string): Promise<void> {
  await expectFlyoutBeside(slot);
  document.body.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true }),
  );
  await waitUntil(
    () => openFlyout() === null,
    "the flyout closed by a press outside",
  );
}

/**
 * The flyout drawn open beside its slot and left open, so the story ends showing it as a person
 * sees it (its screenshot is the flyout's picture).
 */
export async function flyoutLeftOpen(slot: string): Promise<void> {
  await expectFlyoutBeside(slot);
  await animationFrames(2);
  expectTrue(openFlyout() !== null, "the flyout still open");
}

/**
 * Whether a history button is off: the rail's Undo and Redo stay reachable while off, so they say
 * `aria-disabled` and are never the native `disabled` (#1715).
 */
function isOff(button: HTMLButtonElement): boolean {
  return button.getAttribute("aria-disabled") === "true";
}

/**
 * The Undo and Redo buttons.
 */
function historyButtons(): {
  undo: HTMLButtonElement;
  redo: HTMLButtonElement;
} {
  const group = historyToolbar();
  const buttons = group === null ? [] : [...group.querySelectorAll("button")];
  const [undo, redo] = buttons;
  if (buttons.length !== 2 || undo === undefined || redo === undefined) {
    throw new StoryCheckError("Undo and Redo under the rail");
  }
  return { undo, redo };
}

/**
 * A fresh history dims both; the first change lights Undo; an undo lights Redo. The group sits
 * 8 pixels under the rail.
 */
export async function undoDimmedUntilAChange(): Promise<void> {
  await railReady();
  // A fresh history dims both buttons; one undoable change lights Undo alone.
  expectTrue(
    isOff(historyButtons().undo) && isOff(historyButtons().redo),
    "both dimmed",
  );
  useBoardStore.getState().setHistory({ undo: 1, redo: 0 });
  await waitUntil(
    () => !isOff(historyButtons().undo),
    "Undo after the first change",
  );
  expectTrue(isOff(historyButtons().redo), "Redo still dimmed");
  // After an undo Redo lights, and the group is measured against the rail above it.
  useBoardStore.getState().setHistory({ undo: 0, redo: 1 });
  await waitUntil(() => !isOff(historyButtons().redo), "Redo after an undo");
  const rail = railToolbar().getBoundingClientRect();
  const group = pageElement(
    "[data-slot='tool-rail'] .nui-tool-rail__history",
    "history group",
  )
    .getBoundingClientRect();
  expectNear(
    group.top - rail.bottom,
    8,
    1,
    "the group 8 pixels under the rail",
  );
  expectNear(group.left, rail.left, 1, "and in line with it");
}

/**
 * A short window (fiveStars 02): nothing scrolls; the lowest tools fold into More tools, so the
 * rail fits its room with every tool still 44 pixels below the one above, Select and More blocks
 * stay, and Undo and Redo are on screen.
 */
export async function shortWindowFolds(): Promise<void> {
  await railReady();
  await waitUntil(
    () => document.querySelector("[data-rail-folded]") !== null,
    "the lowest tools folded into More tools",
  );
  await animationFrames(2);
  const toolbar = railToolbar();
  expectTrue(toolbar.scrollHeight <= toolbar.clientHeight + 1, "the rail does not scroll");
  const tops = railButtons().map((button) => button.getBoundingClientRect().top);
  for (let index = 1; index < tops.length; index++) {
    const gap = (tops[index] ?? Number.NaN) - (tops[index - 1] ?? Number.NaN);
    expectNear(gap, 44, 1, `tool ${index}`);
  }
  const ids = railButtons().map((button) => button.dataset["tool"]);
  expectEqual(ids[0], "select", "Select and Hand stay");
  expectTrue(ids.includes("more"), "More blocks stays");
  const group = historyButtons().redo.getBoundingClientRect();
  expectTrue(group.bottom <= innerHeight, "Redo is on screen");
}

/**
 * More blocks' flyout drawn open beside its slot (ADR-0072): New sub board, Link a board and
 * Image (ADR-0117), in that order, and left open so the story ends showing it.
 */
export async function moreBlocksLeftOpen(): Promise<void> {
  await expectFlyoutBeside("more");
  const rows = [...openFlyout()?.querySelectorAll("[role^='menuitem']") ?? []]
    .map((row) => (row.textContent ?? "").trim());
  expectEqual(
    rows.join(" | "),
    "New sub board | Link a board | Image",
    "the ways to make a block with no tool",
  );
  await animationFrames(2);
  expectTrue(openFlyout() !== null, "the flyout still open");
}

/**
 * A press on More blocks runs nothing and opens its flyout; Link a board runs its own view
 * command, closes the flyout and leaves the tool in use and the slot's face as they were.
 */
export async function moreBlocksRunsItsRow(): Promise<void> {
  await railReady();
  // Pressing the slot only opens the flyout.
  railButton("more").click();
  await waitUntil(() => openFlyout() !== null, "More blocks' flyout");
  expectEqual(RAIL_RUNS.length, 0, "the press ran nothing");
  // Choosing Link a board runs its command and leaves the tool and the slot's face alone.
  const row = [
    ...openFlyout()?.querySelectorAll<HTMLElement>("[role^='menuitem']") ?? [],
  ]
    .find((each) => (each.textContent ?? "").includes("Link a board"));
  if (row === undefined) throw new StoryCheckError("no Link a board row");
  row.click();
  await waitUntil(() => openFlyout() === null, "the flyout closed by the pick");
  expectEqual(
    RAIL_RUNS.map((call) => call.command).join(" "),
    "app.board.link_board",
  );
  expectEqual(
    useBoardStore.getState().tool,
    "select",
    "the tool in use is unchanged",
  );
  expectEqual(
    railButton("more").getAttribute("aria-label"),
    "More blocks",
    "the slot's face",
  );
}

/**
 * The lock dot on the rail, or null when no tool is locked (#175).
 */
function lockDot(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-rail-lock]");
}

/**
 * The sticky tool locked from the start: a 6 pixel dot just inside its slot's bottom right corner,
 * the slot's name saying so, and no other slot marked.
 */
export async function lockedToolShowsItsDot(): Promise<void> {
  await railReady();
  await waitUntil(() => lockDot() !== null, "the lock dot");
  // The dot is 6 pixels square and sits inside the slot's bottom right corner.
  const dot = lockDot()?.getBoundingClientRect();
  const slot = railButton("sticky").getBoundingClientRect();
  if (dot === undefined) throw new StoryCheckError("no lock dot");
  expectNear(dot.width, 6, 0.5, "the dot's width");
  expectNear(dot.height, 6, 0.5, "the dot's height");
  expectTrue(
    dot.right <= slot.right && dot.bottom <= slot.bottom,
    "the dot inside its slot",
  );
  expectTrue(
    dot.left > slot.left + slot.width / 2 &&
      dot.top > slot.top + slot.height / 2,
    "the dot at the slot's bottom right",
  );
  // The slot's name says it is locked, and no other slot does.
  expectEqual(
    railButton("sticky").getAttribute("aria-label"),
    "Sticky note, locked",
  );
  const marked = railButtons().filter((button) =>
    (button.getAttribute("aria-label") ?? "").endsWith(", locked")
  );
  expectEqual(marked.length, 1, "one slot marked locked");
}

/**
 * A double click on the sticky's slot locks the tool, as two presses and a double click reach the
 * page; a press on it again unlocks it; and a double click on Select locks nothing.
 */
export async function doubleClickLocksTheTool(): Promise<void> {
  await railReady();
  const sticky = railButton("sticky");
  // As a person's double click: two presses, each drawn, then the browser's double click.
  sticky.click();
  await animationFrames(1);
  sticky.click();
  await animationFrames(1);
  sticky.dispatchEvent(
    new MouseEvent("dblclick", { bubbles: true, detail: 2 }),
  );
  await waitUntil(
    () => useBoardStore.getState().toolLocked,
    "the sticky tool locked",
  );
  expectEqual(useBoardStore.getState().tool, "sticky", "the tool");
  await waitUntil(() => lockDot() !== null, "the lock dot");
  expectTrue(
    RAIL_RUNS.some((run) => run.command === "app.tool.lock"),
    "the lock ran its registered command",
  );
  // A press on the locked slot again ends the lock.
  railButton("sticky").click();
  await waitUntil(() => !useBoardStore.getState().toolLocked, "the lock ended");
  await waitUntil(() => lockDot() === null, "the dot gone");
  expectEqual(useBoardStore.getState().tool, "sticky", "the tool stays picked");
  // Select is never one-time: a double click there switches to Hand and back, and locks nothing.
  const select = railButton("select");
  select.click();
  await animationFrames(1);
  select.click();
  await animationFrames(1);
  select.dispatchEvent(
    new MouseEvent("dblclick", { bubbles: true, detail: 2 }),
  );
  await animationFrames(2);
  expectEqual(
    useBoardStore.getState().toolLocked,
    false,
    "Select does not lock",
  );
  expectEqual(lockDot(), null, "no dot on Select");
}
