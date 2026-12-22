/// <reference lib="dom" />
/**
 * @module
 * Play steps for the type size (#217): the size cell reads Auto for a sticky at Auto, the size
 * for a note, and Mixed, with the size box empty, for two stickies of different sizes; three
 * stickies of different lengths dim the sizes the longest would outgrow, each saying which, and
 * the largest left takes all three as one change; "abc" typed in the size box is refused where it
 * is and changes nothing; Ctrl+Shift+. steps the size, by the key's place; and a sticky at Auto
 * lists the sizes in More with Auto the one chosen, the list left open for the picture.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { expectInsideWindow, expectScrollCue } from "./menuEdgePlays.ts";
import { menuOpen, menuPanels } from "./menuPlays.ts";
import { openWithPointer } from "./popoverPlays.ts";
import {
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The size cell of a sticky (with Auto) and of a note.
 */
const STICKY_SIZE = "style.size.auto.fontSize.style";
const NOTE_SIZE = "style.size.fontSize.style";

/**
 * The three stickies of different lengths.
 */
const THREE = Object.freeze(["size-short", "size-mid", "size-long"]);

/**
 * Selects `ids` and waits for the bar over them.
 */
async function selectAndWait(
  state: HarnessState,
  ids: readonly string[],
): Promise<void> {
  state.select(ids);
  await waitUntil(toolbarShown, "the toolbar");
  await toolbarAtRest();
}

/**
 * The size cell for `ids` shows `expected`, and is left so for the picture.
 */
export function sizeCellReads(
  ids: readonly string[],
  control: string,
  expected: string,
): () => Promise<void> {
  return async () => {
    const state = await settledHarness();
    await selectAndWait(state, ids);
    expectEqual(
      toolbarControl(control).textContent?.trim(),
      expected,
      "the size cell",
    );
  };
}

/**
 * Opens the sticky's font size through More and answers the size list: the sticky bar's 672 cap
 * (#1794) folds the size cell into More, whose "Font size" row opens the list as a submenu.
 */
async function openFoldedSizes(): Promise<HTMLElement> {
  expectTrue(!toolbarControls().includes(STICKY_SIZE), "the size cell folded into More");
  toolbarControl("more").click();
  await waitUntil(() => menuPanels().length === 1, "More's menu");
  const row = [...(menuPanels()[0]?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
    .find((each) => each.querySelector(".nui-menu__text")?.textContent?.trim() === "Font size");
  expectDefined(row, "More's Font size row").click();
  await waitUntil(() => menuPanels().length === 2, "the Font size list");
  await animationFrames(3);
  return expectDefined(menuPanels()[1], "the Font size list");
}

/**
 * A sticky at Auto: its size cell is folded into More at the bar's 672 cap (#1794), so Font size in
 * More lists the sizes with Auto the one chosen, and the list is left open for the picture.
 */
export async function autoSizeChosen(): Promise<void> {
  const state = await settledHarness();
  await selectAndWait(state, ["size-short"]);
  const list = await openFoldedSizes();
  const rows = [...list.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  expectSameList(
    rows.filter((row) => row.getAttribute("aria-checked") === "true").map((row) =>
      (row.querySelector(".nui-menu__text")?.textContent ?? row.textContent ?? "").trim()
    ),
    ["Auto"],
    "Auto the only size chosen",
  );
  await toolbarAtRest();
}

/**
 * Two stickies of 18 and 36: Font size in More lists the sizes with none chosen, which is what
 * Mixed means for a list, and the list is left open for the picture.
 */
export async function mixedSizeBox(): Promise<void> {
  const state = await settledHarness();
  await selectAndWait(state, ["size-18", "size-36"]);
  const list = await openFoldedSizes();
  const rows = [...list.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  expectTrue(rows.length > 2, `a row for each size (${rows.length})`);
  expectSameList(
    rows.filter((row) => row.getAttribute("aria-checked") === "true").map((row) => row.textContent),
    [],
    "no size chosen, as the sizes differ",
  );
  await toolbarAtRest();
}

/**
 * The size menu's rows: each size's words and whether it is dimmed, with the reason under it.
 */
function sizeRows(
  popup: HTMLElement,
): { size: string; dimmed: boolean; reason: string }[] {
  return [...popup.querySelectorAll<HTMLElement>('[role^="menuitem"]')].map(
    (row) => ({
      size: (row.querySelector(".nui-menu__label, .nui-menu__text")?.textContent ??
        row.textContent ?? "").trim(),
      dimmed: row.getAttribute("aria-disabled") === "true",
      reason: row.querySelector(".nui-menu__description")?.textContent ?? "",
    }),
  );
}

/**
 * Three stickies of different lengths: the sizes the long one would outgrow are dimmed, each
 * saying so, the larger past the first dimmed all dimmed; the largest left sets all three as one
 * change; "abc" in a note's size box is refused and changes nothing.
 */
export async function threeStickiesTakeTheLargestThatFits(): Promise<void> {
  const state = await settledHarness();
  await selectAndWait(state, THREE);
  const popup = await openFoldedSizes();
  // The size list is longer than the menu's height: it lies inside the window and says it scrolls (#1110).
  expectInsideWindow(popup, "the size list");
  await expectScrollCue(popup, "the size list");
  const rows = sizeRows(popup).filter((row) => row.size !== "Auto");
  const sizes = rows.map((row) => Number.parseFloat(row.size));
  const firstDimmed = rows.findIndex((row) => row.dimmed);
  expectTrue(
    firstDimmed > 0,
    `some sizes dimmed and some not: ${JSON.stringify(rows)}`,
  );
  expectTrue(
    rows.slice(firstDimmed).every((row) => row.dimmed),
    "every larger size dimmed",
  );
  expectTrue(
    rows.slice(firstDimmed).every((row) => row.reason.startsWith("Too big for")),
    "each dimmed size says which sticky it is too big for",
  );
  const largest = expectDefined(
    sizes[firstDimmed - 1],
    "the largest size that fits",
  );
  const from = state.log().length;
  // The menu's rows count Auto first, so the largest that fits is the row at the first dimmed
  // size's place among the sizes.
  const row = [...popup.querySelectorAll<HTMLElement>('[role^="menuitem"]')][
    firstDimmed
  ];
  expectDefined(row, "the largest row that fits").click();
  await waitUntil(
    () => THREE.every((id) => state.block(id)?.style.fontSize === largest),
    `all three at ${largest}`,
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.style"],
    "one change for the three",
  );
  await typedAbcChangesNothing(state);
  await leaveTheDimmedListOpen(state);
}

/**
 * Ends on the three stickies' folded Font size list open, so the picture shows the sizes they
 * would outgrow dimmed with the reason under each (#3417, #3557).
 */
async function leaveTheDimmedListOpen(state: HarnessState): Promise<void> {
  await pressKey("Escape");
  await waitUntil(() => !menuOpen(), "the menu closed");
  await selectAndWait(state, THREE);
  const rows = sizeRows(await openFoldedSizes()).filter((row) => row.size !== "Auto");
  const dimmed = rows.filter((row) => row.dimmed);
  expectTrue(dimmed.length > 0 && dimmed.length < rows.length, "some sizes dimmed, some not");
  expectTrue(
    dimmed.every((row) => row.reason.startsWith("Too big for")),
    "each dimmed size says which sticky it is too big for",
  );
}

/**
 * "abc" typed in a note's size box and Enter: the box outlined as wrong, nothing sent, the note's
 * size as it was. The sticky's size cell is folded into More, which lists sizes only, so the box
 * is read on the note, whose bar keeps it.
 */
async function typedAbcChangesNothing(state: HarnessState): Promise<void> {
  await waitUntil(() => !menuOpen(), "the menu closed");
  await selectAndWait(state, ["size-note"]);
  const size = state.block("size-note")?.style.fontSize;
  const popup = await openWithPointer(NOTE_SIZE);
  const box = expectDefined(
    popup.querySelector<HTMLInputElement>('input[aria-label="Font size"]') ??
      undefined,
    "the size box",
  );
  const from = state.log().length;
  // The native setter bypasses React's value tracking, so the input event is seen as a change.
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(box, "abc");
  box.dispatchEvent(new Event("input", { bubbles: true }));
  box.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  await animationFrames(3);
  // The box is marked invalid and no command ran, so the note keeps its size.
  expectEqual(
    box.getAttribute("aria-invalid"),
    "true",
    "the box outlined as wrong",
  );
  expectSameList(runsSince(state, from), [], "nothing sent");
  expectEqual(state.block("size-note")?.style.fontSize, size, "the size as was");
}

/**
 * A note at 14: Ctrl+Shift with the full stop's key (">" on US, ":" on German) steps it to 18,
 * with the comma's key back to 14, each one change.
 */
export async function sizeKeysStepTheSize(): Promise<void> {
  const state = await settledHarness();
  await selectAndWait(state, ["size-note"]);
  const from = state.log().length;
  const press = (key: string, code: string) =>
    globalThis.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        code,
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  // The full stop's key steps the size up the scale, whatever character the layout types.
  press(">", "Period");
  await waitUntil(
    () => state.block("size-note")?.style.fontSize === 18,
    "the note at 18",
  );
  press(":", "Period");
  await waitUntil(
    () => state.block("size-note")?.style.fontSize === 24,
    "the note at 24",
  );
  // The comma's key steps it back down.
  press("<", "Comma");
  await waitUntil(
    () => state.block("size-note")?.style.fontSize === 18,
    "the note at 18 again",
  );
  expectSameList(
    runsSince(state, from),
    Array(3).fill("board.block.style"),
    "one change each",
  );
  await waitUntil(
    () => toolbarControl(NOTE_SIZE).textContent?.trim() === "18",
    "the cell at 18",
  );
}
