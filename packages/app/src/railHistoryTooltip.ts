/**
 * @module
 * The rail's tooltip on Undo and Redo (design specification 4.11.1, #1715): its first line names
 * the step the button would take ("Undo Move 3 blocks") or, while the button is off, why
 * ("Nothing to undo"), with the shortcut under it. The slots' tooltip is `railTooltipBubble.tsx`;
 * this gives Undo and Redo the same bubble through the same hover controller, under the ids
 * `history:undo` and `history:redo`.
 */
import { useEffect, useRef } from "react";
import type { HistoryDepth } from "@notorious/protocol";
import { stepControl } from "./historyDepth.ts";
import { APP_KEY_MAP } from "./keyboard/appKeys.ts";
import type { SlotFace } from "./toolSlots.ts";

/**
 * The prefix of a history button's tooltip id, so it never equals a slot's id.
 */
const HISTORY_PREFIX = "history:";

/**
 * One of the rail's two history buttons.
 */
export type HistoryStep = "undo" | "redo";

/**
 * The tooltip id for a history step.
 */
export function historyTooltipId(step: HistoryStep): string {
  return `${HISTORY_PREFIX}${step}`;
}

/**
 * The step a tooltip id names, or null when it is a slot's.
 */
export function historyStepOf(id: string | null): HistoryStep | null {
  if (id === `${HISTORY_PREFIX}undo`) return "undo";
  if (id === `${HISTORY_PREFIX}redo`) return "redo";
  return null;
}

/**
 * The step of the history button an event is aimed at, or null for anything else. The kit's part
 * ids end in `-undo` and `-redo` inside the rail's history group.
 */
export function historyButtonStep(target: EventTarget | null): HistoryStep | null {
  if (typeof Element === "undefined" || !(target instanceof Element)) return null;
  const button = target.closest(".nui-tool-rail__history button");
  if (button === null) return null;
  if (button.id.endsWith("-undo")) return "undo";
  return button.id.endsWith("-redo") ? "redo" : null;
}

/**
 * The history button for `step` inside `wrapper`, or undefined.
 */
export function historyButton(
  wrapper: HTMLElement | null,
  step: HistoryStep,
): HTMLButtonElement | undefined {
  if (wrapper === null) return undefined;
  const buttons = wrapper.querySelectorAll<HTMLButtonElement>(".nui-tool-rail__history button");
  return [...buttons].find((button) => button.id.endsWith(`-${step}`));
}

/**
 * The keys the kit's Undo and Redo name as their `aria-keyshortcuts`, read from the key map so a
 * screen reader and the tooltip say the same key.
 */
export function historyKeys(): { readonly undoKbd?: string; readonly redoKbd?: string } {
  const undoKbd = APP_KEY_MAP.label("board.history.undo");
  const redoKbd = APP_KEY_MAP.label("board.history.redo");
  return {
    ...(undoKbd === undefined ? {} : { undoKbd }),
    ...(redoKbd === undefined ? {} : { redoKbd }),
  };
}

/**
 * The words of a history button's tooltip: the reason while it is off, else the step it takes,
 * and the shortcut the key map reports for the command (B23: one table for every surface), never a
 * typed one, so a remapped key reads as it runs.
 */
export function historyFace(step: HistoryStep, depth: HistoryDepth): SlotFace {
  const read = stepControl(step, depth);
  const key = APP_KEY_MAP.label(step === "undo" ? "board.history.undo" : "board.history.redo");
  return {
    icon: step === "undo" ? "undo-2" : "redo-2",
    label: read.disabled ?? read.label,
    ...(key === undefined ? {} : { key }),
  };
}

/**
 * Hides the bubble of a history button the moment that button turns off (the person pressed
 * Enter on the last step): it would otherwise stay open and change to "Nothing to undo" under a
 * keyboard that is still on the button. Hovering or focusing the off button again shows the
 * reason.
 */
export function useHideWhenOff(
  shown: string | null,
  history: HistoryDepth,
  hover: (id: string | null) => void,
): void {
  const step = historyStepOf(shown);
  const remaining = step === "undo" ? history.undo : history.redo;
  const was = useRef<{ step: string | null; remaining: number } | null>(null);
  useEffect(() => {
    const before = was.current;
    if (step !== null && before?.step === step && before.remaining > 0 && remaining <= 0) {
      hover(null);
    }
    was.current = { step, remaining };
  }, [step, remaining, hover]);
}
