/**
 * @module
 * What the `Kit/Parts` stories share: the shape of one part's drawing, the line a handler
 * leaves on the page for a play function to find, and the press that checks a handler ran.
 * The parts are drawn in kit.stories.tsx and the files beside it (kitFormParts.tsx,
 * kitBoardParts.tsx, kitChromeParts.tsx); none of these is a story file of its own.
 */
import type { ReactNode } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";

/**
 * One kit part's story: what it draws, the texts its play function checks are on the page,
 * and what the play does after that (a press that must reach a handler, a key, a focus).
 */
export interface KitPart {
  readonly draw: () => ReactNode;
  readonly shown: readonly string[];
  readonly act?: (root: HTMLElement) => void | Promise<void>;
}

/**
 * A handler that does nothing, for the props a part needs but the story does not check.
 */
export const nothing = (): void => {};

/**
 * Leaves a line on the page saying a handler ran, for a play function to find.
 */
export function mark(text: string): void {
  const line = document.createElement("p");
  line.dataset["kitMark"] = "";
  line.textContent = text;
  document.body.append(line);
}

/**
 * Whether a handler left `text` on the page.
 */
export function marked(page: Document, text: string): boolean {
  return [...page.querySelectorAll("[data-kit-mark]")].some((line) => line.textContent === text);
}

/**
 * Presses the first element matching `selector`, and checks its handler left `text`. It looks
 * in the story's root first, then in the whole page, so a part drawn in a layer of its own is
 * found too.
 */
export function press(selector: string, text: string): (root: HTMLElement) => void {
  return (root) => {
    const page = root.ownerDocument;
    const target = root.querySelector<HTMLElement>(selector) ??
      page.querySelector<HTMLElement>(selector);
    expectTrue(target !== null, `there is a ${selector} to press`);
    target?.click();
    expectTrue(marked(page, text), `pressing ${selector} reaches its handler ("${text}")`);
  };
}

/**
 * Presses the element matching `selector` whose text is `label`, in the story's root first and
 * then in the whole page, and checks its handler left `text` on the page.
 */
export function pressText(
  selector: string,
  label: string,
  text: string,
): (root: HTMLElement) => void {
  return (root) => {
    const page = root.ownerDocument;
    const named = (element: HTMLElement) => (element.textContent ?? "").trim() === label;
    const target = [...root.querySelectorAll<HTMLElement>(selector)].find(named) ??
      [...page.querySelectorAll<HTMLElement>(selector)].find(named);
    expectTrue(target !== undefined, `there is a ${selector} named "${label}" to press`);
    target?.click();
    expectTrue(marked(page, text), `pressing "${label}" reaches its handler ("${text}")`);
  };
}

/**
 * Checks the page holds an element matching `selector`, named `what` in the failure.
 */
export function present(selector: string, what: string): (root: HTMLElement) => void {
  return (root) => {
    const found = root.ownerDocument.querySelector(selector);
    expectTrue(found !== null, `the part draws ${what} (${selector})`);
  };
}

/**
 * Waits for the browser to draw a frame, so a part that moves focus or measures itself in an
 * effect has done so before the play reads the page.
 */
export function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Waits for `done` to hold, a frame at a time, for at most two seconds, and fails naming
 * `what` when it never does.
 */
export async function waitFor(done: () => boolean, what: string): Promise<void> {
  const until = performance.now() + 2000;
  while (!done() && performance.now() < until) await nextFrame();
  expectTrue(done(), `${what}, within two seconds`);
}
