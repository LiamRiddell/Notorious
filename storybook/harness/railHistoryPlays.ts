/// <reference lib="dom" />
/**
 * @module
 * Play steps for the rail's Undo and Redo naming the step they would take (design specification
 * 4.11.1, #1715). Undo and Redo name the step as their accessible name and in a tooltip with the
 * key map's shortcut, and they stay reachable while off: a pointer targets them and the keyboard
 * takes them, so the bubble can say why they are off. The pointer steps ask the page what is at the
 * button's center (`elementFromPoint`, what a real mouse would hit) and send the event there; the
 * keyboard steps focus the button, as Tab does, and check what holds the focus.
 */
import { motionPolicy } from "@notorious/ui/motion";
import { type HistoryDepth } from "../../packages/app/src/store/boardStoreTypes.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { railReady } from "./railPlays.ts";
import { RAIL_RUNS } from "./railStory.tsx";

/**
 * The history button for `step`, found by the icon it draws.
 */
function historyButton(step: "undo" | "redo"): HTMLButtonElement {
  const group = expectDefined(
    document.querySelector<HTMLElement>("[data-slot='tool-rail'] .nui-tool-rail__history") ??
      undefined,
    "the history group",
  );
  const found = [...group.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
    button.querySelector(`[data-icon='${step}-2']`) !== null
  );
  return expectDefined(found, `the ${step} button`);
}

/**
 * The tooltip's words beside the rail, or null while none shows.
 */
function tooltipWords(): string | null {
  return document.querySelector("[data-rail-tooltip] [role='tooltip']")?.textContent ?? null;
}

/**
 * Moves the pointer onto the middle of `button` as a mouse does: the page says which element the
 * point belongs to, which must be the button itself (a button that ignores the pointer hands the
 * point to what is behind it, and no tooltip could follow), and the over event goes there.
 */
function pointerOnto(button: HTMLButtonElement, from: Element | null): void {
  const box = button.getBoundingClientRect();
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  expectTrue(hit !== null && button.contains(hit), "a pointer at the button's center reaches it");
  from?.dispatchEvent(
    new PointerEvent("pointerout", { bubbles: true, relatedTarget: hit, pointerType: "mouse" }),
  );
  hit?.dispatchEvent(
    new PointerEvent("pointerover", { bubbles: true, relatedTarget: from, pointerType: "mouse" }),
  );
}

/**
 * Takes the pointer off `button` to the empty canvas.
 */
function pointerAway(button: HTMLButtonElement): void {
  button.dispatchEvent(
    new PointerEvent("pointerout", { bubbles: true, relatedTarget: null, pointerType: "mouse" }),
  );
}

/**
 * Gives `button` the keyboard as Tab does, and checks it holds it and shows the focus ring.
 */
function tabOnto(button: HTMLButtonElement): void {
  button.focus();
  expectTrue(document.activeElement === button, "the button takes the keyboard");
  expectTrue(button.matches(":focus-visible"), "its focus ring shows");
}

/**
 * Sets the history the rail reads.
 */
function setHistory(depth: HistoryDepth): void {
  useBoardStore.getState().setHistory(depth);
}

/**
 * Waits for the bubble to hold `text`.
 */
async function bubbleSays(text: string, what: string): Promise<void> {
  await waitUntil(() => (tooltipWords() ?? "").includes(text), what);
}

/**
 * Undo and Redo read the step they would take, or why they are off, as name and bubble, on the
 * pointer and on the keyboard; the bubble holds the key map's shortcut, is gone after the pointer
 * leaves or the focus does, and a press on an off button runs nothing.
 */
export async function undoAndRedoNameTheirStep(): Promise<void> {
  await railReady();
  const undo = historyButton("undo");
  const redo = historyButton("redo");
  // A fresh history: both off, each with its reason as its name, and neither natively disabled.
  expectEqual(undo.getAttribute("aria-label"), "Nothing to undo", "off, Undo");
  // The screen reader hears the key the key map gives, the one the bubble shows.
  expectEqual(undo.getAttribute("aria-keyshortcuts"), "Control+Z", "Undo's key");
  expectEqual(redo.getAttribute("aria-keyshortcuts"), "Control+Shift+Z", "Redo's key");
  expectEqual(redo.getAttribute("aria-label"), "Nothing to redo", "off, Redo");
  expectTrue(!undo.disabled && !redo.disabled, "an off button is not natively disabled");
  expectEqual(undo.getAttribute("aria-disabled"), "true", "off, Undo says so");
  // The pointer reaches the off Redo and its bubble gives the reason and the shortcut.
  pointerOnto(redo, null);
  await bubbleSays("Nothing to redo", "the off Redo giving its reason");
  expectTrue((tooltipWords() ?? "").includes("Ctrl"), "the shortcut beside the reason");
  pointerAway(redo);
  await waitUntil(() => tooltipWords() === null, "the bubble gone after the pointer left");
  // The keyboard reaches the off Undo and shows the same, and the bubble goes with the focus.
  tabOnto(undo);
  await bubbleSays("Nothing to undo", "the off Undo giving its reason on focus");
  const runs = RAIL_RUNS.length;
  undo.click();
  expectEqual(RAIL_RUNS.length, runs, "a press on an off Undo runs nothing");
  undo.blur();
  await waitUntil(() => tooltipWords() === null, "the bubble gone after the focus left");
  // One change to take back: Undo names it, Redo still gives its reason.
  setHistory({ undo: 1, redo: 0, undoLabel: "Move 3 blocks" });
  await waitUntil(
    () => undo.getAttribute("aria-label") === "Undo Move 3 blocks",
    "Undo naming its step",
  );
  expectEqual(redo.getAttribute("aria-label"), "Nothing to redo", "Redo's reason");
  pointerOnto(undo, null);
  await bubbleSays("Undo Move 3 blocks", "the bubble naming the step");
  expectTrue((tooltipWords() ?? "").includes("Z"), "with the key map's key for Undo");
  // After the undo the step moves to Redo, and Undo's stale name is not read.
  setHistory({ undo: 0, redo: 1, undoLabel: "Move 3 blocks", redoLabel: "Move 3 blocks" });
  await waitUntil(
    () => redo.getAttribute("aria-label") === "Redo Move 3 blocks",
    "Redo naming its step",
  );
  expectEqual(undo.getAttribute("aria-label"), "Nothing to undo", "stale name");
  pointerOnto(redo, undo);
  await bubbleSays("Redo Move 3 blocks", "the bubble naming Redo's step");
  expectTrue((tooltipWords() ?? "").includes("Shift"), "with the key map's key for Redo");
  pointerAway(redo);
  await waitUntil(() => tooltipWords() === null, "the bubble gone again");
}

/**
 * A focused Undo that turns off, because the last step was taken, closes its bubble: it neither
 * stays open nor changes to "Nothing to undo" under the person's keyboard.
 */
export async function bubbleClosesWhenTheStepRunsOut(): Promise<void> {
  await railReady();
  setHistory({ undo: 1, redo: 0, undoLabel: "Add a note" });
  const undo = historyButton("undo");
  await waitUntil(() => undo.getAttribute("aria-label") === "Undo Add a note", "Undo named");
  tabOnto(undo);
  await bubbleSays("Undo Add a note", "the bubble on the focused Undo");
  setHistory({ undo: 0, redo: 1, redoLabel: "Add a note" });
  await waitUntil(() => tooltipWords() === null, "the bubble closed as Undo turned off");
  expectTrue(document.activeElement === undo, "the keyboard stays on Undo");
}

/**
 * Under reduced motion the bubble still shows on the pointer and runs no animation.
 */
export async function bubbleShowsUnderReducedMotion(): Promise<void> {
  await railReady();
  motionPolicy.choose("on");
  try {
    pointerOnto(historyButton("redo"), null);
    await bubbleSays("Nothing to redo", "the bubble under reduced motion");
    await animationFrames(2);
    const bubble = expectDefined(
      document.querySelector<HTMLElement>("[data-rail-tooltip]") ?? undefined,
      "the bubble",
    );
    const running = bubble.getAnimations({ subtree: true }).length;
    expectEqual(running, 0, "no animation runs on the bubble");
  } finally {
    motionPolicy.choose("system");
  }
}

/**
 * The number a token's opacity comes to on this page, read through a probe.
 */
function tokenOpacity(token: string): number {
  const probe = document.createElement("span");
  probe.style.opacity = `var(--${token})`;
  document.body.append(probe);
  const value = Number.parseFloat(getComputedStyle(probe).opacity);
  probe.remove();
  return value;
}

/**
 * Holds `key` on the focused `button` and answers what the button looks like once it has settled
 * under the key: its fill, its scale and whether the page marked it as pressed. The fill and the
 * scale move over 120 ms, so they are read after the button's own transitions have ended; a read in
 * the same tick would see the start of a move that the rule under test might have allowed.
 */
async function heldLook(
  button: HTMLButtonElement,
  key: string,
): Promise<{ background: string; scale: string; marked: boolean }> {
  button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  await Promise.allSettled(button.getAnimations().map((animation) => animation.finished));
  const style = getComputedStyle(button);
  return {
    background: style.backgroundColor,
    scale: style.scale,
    marked: button.getAttribute("data-key-press") === "true",
  };
}

/**
 * Lets go of `key` on `button`.
 */
function letGo(button: HTMLButtonElement, key: string): void {
  button.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
}

/**
 * An off Undo and Redo look off and stay still under a held key: their content at `opacity-disabled`
 * on a button at full opacity, and a held Enter or Space, though the page marks the press, runs
 * nothing and draws no pressed fill and no scale. An Undo and Redo that are on do run, and do show
 * the pressed scale, so the check is not on a rule that never matches.
 */
export async function offButtonsStayStillUnderAHeldKey(): Promise<void> {
  await railReady();
  const wanted = tokenOpacity("opacity-disabled");
  for (const step of ["undo", "redo"] as const) {
    const button = historyButton(step);
    tabOnto(button);
    const rest = getComputedStyle(button);
    const restBackground = rest.backgroundColor;
    expectEqual(rest.opacity, "1", `${step}: the button itself is not dimmed`);
    const icon = expectDefined(
      button.querySelector<HTMLElement>(".nui-toolbar-button__icon") ?? undefined,
      `${step}'s icon`,
    );
    expectEqual(Number.parseFloat(getComputedStyle(icon).opacity), wanted, `${step}: the content`);
    const runs = RAIL_RUNS.length;
    for (const key of ["Enter", " "]) {
      const held = await heldLook(button, key);
      expectTrue(held.marked, `${step}: the page marks the held ${JSON.stringify(key)}`);
      expectEqual(held.background, restBackground, `${step}: no pressed fill`);
      expectEqual(held.scale, "none", `${step}: no pressed scale`);
      letGo(button, key);
    }
    expectEqual(RAIL_RUNS.length, runs, `${step}: a held key runs nothing`);
  }
  // On, a held key does show the pressed look, and a press runs the command.
  setHistory({ undo: 1, redo: 1, undoLabel: "Add a note", redoLabel: "Add a note" });
  const redo = historyButton("redo");
  await waitUntil(() => redo.getAttribute("aria-label") === "Redo Add a note", "Redo on");
  tabOnto(redo);
  const held = await heldLook(redo, "Enter");
  expectTrue(held.marked && held.scale !== "none", "Redo on shows the pressed scale");
  letGo(redo, "Enter");
  const before = RAIL_RUNS.length;
  redo.click();
  expectEqual(RAIL_RUNS.length, before + 1, "a press on Redo runs once");
  expectEqual(RAIL_RUNS.at(-1)?.command, "board.history.redo", "and it is Redo");
}
