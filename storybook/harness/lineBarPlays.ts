/// <reference lib="dom" />
/**
 * @module
 * Play steps for the cells the selected line's toolbar gains (`App/Connector toolbar`, #1901,
 * ADR-0459), each on the real board: the color dot opens the board's colors and a color chosen
 * sets the line as one change; Line style opens width, type, pattern, opacity and a Line jumps
 * switch, each choice one change, the switch dimmed for a curved line; Add text opens Add text
 * with Text direction, Text size and Text color under it, the last three dimmed until the line
 * has a label; Add object at the end puts a sticky past the line's end with a connector in the
 * line's style; and Copy style from one line, from More, pastes onto two others with Ctrl+Alt+V as
 * one change that Ctrl+Z takes back.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import { expectCheckedSwatchInView, expectPresetsUsable } from "./stylePopoverChecks.ts";
import { closeStylePopover } from "./popoverPlays.ts";
import { line, menuRow, openLineStyle, openMenu, selectLines } from "./connectorToolbarPlays.ts";
import { runsSince, toolbarAtRest, toolbarControl, toolbarElement } from "./toolbarPlays.ts";

/**
 * The popup under a cell of the bar, once it is open and placed.
 */
async function popupOf(control: string): Promise<HTMLElement> {
  toolbarControl(control).click();
  await waitUntil(
    () => toolbarElement().querySelector("[data-toolbar-popup]") !== null,
    `${control}'s popup`,
  );
  await animationFrames(3);
  return expectDefined(
    toolbarElement().querySelector<HTMLElement>("[data-toolbar-popup]") ?? undefined,
    "the popup",
  );
}

/**
 * The open menu's row whose words include `label`, as a row with a key beside its name reads.
 */
function rowShowing(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
    .find((each) => (each.textContent ?? "").includes(label));
  return expectDefined(found, `the ${label} row`);
}

/**
 * The color dot: it is a filled dot, opens the board's colors with the current one in view, and a
 * color chosen sets the line as one `board.connector.style` when the popover closes.
 */
export async function lineColorDot(): Promise<void> {
  const state = await settledHarness();
  await selectLines(state, ["line-auto"]);
  const dot = toolbarControl("lineColor.color");
  expectTrue(dot.querySelector("[data-swatch-button]") !== null, "a filled dot");
  const from = state.log().length;
  const popup = await popupOf("lineColor.color");
  expectCheckedSwatchInView(popup);
  expectEqual(popup.querySelector('[data-part="thickness"]'), null, "no width in the colors");
  const blue = expectDefined(
    popup.querySelector<HTMLElement>('[data-swatch="blue"]') ?? undefined,
    "the blue swatch",
  );
  blue.click();
  await closeStylePopover();
  await waitUntil(() => line(state, "line-auto")?.style?.color === "blue", "the line blue");
  expectSameList(runsSince(state, from), ["board.connector.style"], "one change");
  await toolbarAtRest();
}

/**
 * Line style: width, type, pattern, opacity and Line jumps, the switch turning jumps on in one
 * change and dimmed once the line is curved. Left open for the picture.
 */
export async function lineStylePopover(): Promise<void> {
  // Open the popover on one line and check every part is drawn, with no colors among them.
  const state = await settledHarness();
  await selectLines(state, ["line-auto"]);
  const from = state.log().length;
  const popup = await openLineStyle();
  expectPresetsUsable(popup);
  for (
    const part of ['[data-part="thickness"]', '[data-part="opacity"]', '[data-part="line-jumps"]']
  ) {
    expectTrue(popup.querySelector(part) !== null, `the ${part} part`);
  }
  expectTrue(popup.querySelector('[data-shape="curved"]') !== null, "the types");
  expectEqual(popup.querySelector("[data-swatch]"), null, "no colors in Line style");
  const jumps = () =>
    expectDefined(
      popup.querySelector<HTMLButtonElement>('[data-part="line-jumps"] [role="switch"]') ??
        undefined,
      "the Line jumps switch",
    );
  expectEqual(jumps().getAttribute("aria-checked"), "false", "jumps off");
  jumps().click();
  await waitUntil(() => line(state, "line-auto")?.style?.jumps === "on", "jumps on");
  const curved = expectDefined(
    popup.querySelector<HTMLElement>('[data-shape="curved"]') ?? undefined,
    "the Curved type",
  );
  curved.click();
  await waitUntil(() => line(state, "line-auto")?.style?.shape === "curved", "the line curved");
  await waitUntil(() => jumps().disabled, "Line jumps dimmed on a curved line");
  expectSameList(
    runsSince(state, from),
    ["board.connector.style", "board.connector.style"],
    "one change for each choice",
  );
  await animationFrames(3);
}

/**
 * Add text: its popover lists Add text, Text direction, Text size and Text color, the last three
 * dimmed with no label; Add text opens the label for typing and writes nothing; the popover is
 * left open for the picture.
 */
export async function lineTextPopover(): Promise<void> {
  const state = await settledHarness();
  await selectLines(state, ["line-auto"]);
  const from = state.log().length;
  await openMenu("lineText.text");
  const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const names = rows.map((row) => (row.textContent ?? "").trim());
  for (const name of ["Add text", "Text direction", "Text size", "Text color"]) {
    expectTrue(names.some((each) => each.startsWith(name)), `the ${name} row`);
  }
  expectEqual(
    menuRow("Add text").getAttribute("aria-disabled"),
    null,
    "Add text enabled",
  );
  expectEqual(
    rows.find((row) => (row.textContent ?? "").includes("Text size"))?.getAttribute(
      "aria-disabled",
    ),
    "true",
    "Text size dimmed until there is a label",
  );
  // Add text opens a new label for typing where it sits, and writes nothing yet.
  menuRow("Add text").click();
  await waitUntil(
    () => document.querySelector('[data-label-of][contenteditable="plaintext-only"]') !== null,
    "the label open for typing",
  );
  expectSameList(runsSince(state, from), [], "nothing written before the label is typed");
  // Escape on the editor, with nothing typed, drops the empty label.
  document.querySelector('[data-label-of][contenteditable="plaintext-only"]')?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await waitUntil(
    () => document.querySelector('[data-label-of][contenteditable="plaintext-only"]') === null,
    "the editor closed",
  );
  await toolbarAtRest();
  // The menu Add text closed is still leaving with its exit motion; it is waited out, so the press
  // below opens a new one and does not meet the leaving one.
  await waitUntil(() => document.querySelector('[role="menu"]') === null, "the last menu gone");
  await openMenu("lineText.text");
  // Left open for the picture.
  await animationFrames(5);
  expectTrue(document.querySelector('[role="menu"]') !== null, "the popover stays open");
}

/**
 * Add object at the end: a sticky past the line's end, the line kept and a second connector in
 * its style from the end block to the sticky, in one change.
 */
export async function addObjectAtTheEnd(): Promise<void> {
  const state = await settledHarness();
  const before = { blocks: state.blocks().length, lines: state.connectors().length };
  const was = expectDefined(line(state, "line-auto"), "the line");
  await selectLines(state, ["line-auto"]);
  const from = state.log().length;
  await openMenu("lineInsert.end");
  menuRow("Sticky note").click();
  await waitUntil(() => state.connectors().length === before.lines + 1, "the line reaches it");
  expectEqual(state.blocks().length, before.blocks + 1, "one sticky added");
  expectSameList(runsSince(state, from), ["board.connector.insert_block"], "one change");
  const added = expectDefined(state.blocks().at(-1), "the sticky");
  const first = expectDefined(line(state, "line-auto"), "the line");
  expectSameList([first.from, first.to], [was.from, was.to], "the line keeps its ends");
  const second = expectDefined(state.connectors().at(-1), "the new connector");
  expectSameList(
    [second.from, second.to],
    [was.to, added.id],
    "from the end block to the sticky",
  );
  await toolbarAtRest();
}

/**
 * Presses Ctrl+Alt and a letter on its key, as the board's shortcuts read it.
 */
async function ctrlAlt(letter: string): Promise<void> {
  const fields = {
    key: letter.toLowerCase(),
    code: `Key${letter}`,
    ctrlKey: true,
    altKey: true,
    bubbles: true,
    cancelable: true,
    composed: true,
  };
  globalThis.dispatchEvent(new KeyboardEvent("keydown", fields));
  globalThis.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(2);
}

/**
 * Copy style from a dashed red elbowed line in More's menu, pasted onto two other lines with
 * Ctrl+Alt+V as one `board.connector.style`, which Ctrl+Z takes back in one step.
 */
export async function copyStyleBetweenLines(): Promise<void> {
  const state = await settledHarness();
  useBoardStore.getState().keepStyle(null);
  expectTrue(
    state.remote([{
      command: "board.connector.style",
      input: {
        ids: ["line-sides"],
        patch: { stroke: "dashed", color: "red", shape: "elbowed", width: 6, jumps: "on" },
      },
    }]),
    "the remote style to be taken",
  );
  await waitUntil(() => line(state, "line-sides")?.style?.color === "red", "line-sides red");
  await waitUntil(() => state.connectorPaths().has("line-sides"), "line-sides drawn again");
  await selectLines(state, ["line-sides"]);
  // Copy style from the bar's More, the menu's row; the paste below is the key.
  toolbarControl("more").click();
  await waitUntil(() => document.querySelector('[role="menu"]') !== null, "More's menu");
  rowShowing("Copy style").click();
  await waitUntil(() => useBoardStore.getState().styleClipboard !== null, "a style kept");
  expectEqual(useBoardStore.getState().styleClipboard?.kind, "connector", "a line's style");
  const targets = state.connectors().map((each) => each.id).filter((id) => id !== "line-sides")
    .slice(0, 2);
  expectEqual(targets.length, 2, "two lines to paste onto");
  await selectLines(state, targets);
  const from = state.log().length;
  await ctrlAlt("V");
  await waitUntil(
    () => targets.every((id) => line(state, id)?.style?.color === "red"),
    "both lines red",
  );
  expectSameList(runsSince(state, from), ["board.connector.style"], "one change");
  for (const id of targets) {
    const style = line(state, id)?.style;
    expectEqual(
      JSON.stringify([style?.stroke, style?.shape, style?.width, style?.jumps]),
      JSON.stringify(["dashed", "elbowed", 6, "on"]),
      `${id}'s style`,
    );
  }
  // One change, so one Ctrl+Z clears the color from both.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => targets.every((id) => line(state, id)?.style?.color !== "red"),
    "Ctrl+Z takes it back",
  );
  useBoardStore.getState().keepStyle(null);
}
