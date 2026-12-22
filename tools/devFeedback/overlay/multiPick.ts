/// <reference lib="dom" />
/**
 * @module
 * Several picks in one thread (docs/architecture/dev-feedback.md, Element anchoring). While picking,
 * a click with Shift held adds the element under the pointer to the thread, marks it, and keeps
 * picking; the next plain click picks the last element and opens the comment box, and the thread
 * carries the earlier ones as `more`. Picking ends or the box opens and the marks go. A canvas item
 * is never an extra pick, and at most `FEEDBACK_LIMITS.morePicks` are kept.
 */
import { FEEDBACK_LIMITS, type FeedbackCapture } from "../schema.ts";
import { isItemAt } from "./canvasItems.ts";
import { documentScope } from "./capture.ts";
import { nameOf, snippetOf, sourceOf } from "./describe.ts";
import { selectorPath } from "./selector.ts";
import { pickAt } from "./pick.ts";
import { make } from "./parts.ts";

/**
 * One extra pick as the capture carries it.
 */
export type MorePick = NonNullable<FeedbackCapture["more"]>[number];

/**
 * The extra pick a capture of an element makes: enough to find it and to see what it is.
 */
export function morePickOf(capture: FeedbackCapture): MorePick {
  const { selector, tag, name, snippet } = capture.element;
  return {
    selector,
    tag,
    ...(name === undefined ? {} : { name }),
    snippet,
    ...(capture.source === undefined ? {} : { source: capture.source }),
  };
}

/**
 * The extra pick of an element, read directly: its selector, tag, name, text and place. It reads
 * no markup snapshot and no computed style, which only the final pick of a thread carries, so a
 * shift-click costs a few attribute reads and not a style pass.
 */
export function morePickOfElement(element: Element): MorePick {
  const name = nameOf(element);
  const source = sourceOf(element);
  return {
    selector: selectorPath(element, documentScope(element.ownerDocument)),
    tag: element.tagName.toLowerCase(),
    ...(name === undefined ? {} : { name }),
    snippet: snippetOf(element),
    ...(source === undefined ? {} : { source }),
  };
}

/**
 * The picks added so far, with the mark that shows each one on the page.
 */
export class ExtraPicks {
  readonly #page: Document;
  readonly #mount: HTMLElement;
  readonly #held: {
    readonly element: Element;
    readonly pick: MorePick;
    readonly mark: HTMLElement;
  }[] = [];

  /**
   * Marks are drawn into `mount`, the overlay's layer.
   */
  constructor(page: Document, mount: HTMLElement) {
    this.#page = page;
    this.#mount = mount;
  }

  /**
   * How many extra picks are held.
   */
  get count(): number {
    return this.#held.length;
  }

  /**
   * Handles a click while picking. With Shift it adds the element and answers null, so picking goes
   * on; without it, it answers the capture of the element, carrying the extras, and lets them go.
   */
  pick(target: Element, click: MouseEvent): FeedbackCapture | null {
    if (click.shiftKey) {
      this.#add(target, click);
      return null;
    }
    const capture = pickAt(this.#page, target, click);
    const picks = this.#held.filter((held) => held.element !== target && held.element.isConnected)
      .map((held) => held.pick);
    this.clear();
    return picks.length === 0 ? capture : { ...capture, more: picks };
  }

  /**
   * Forgets every extra pick and takes its mark off the page.
   */
  clear(): void {
    for (const held of this.#held) this.#leave(held.mark);
    this.#held.length = 0;
    this.#page.defaultView?.removeEventListener("scroll", this.#follow, true);
    this.#page.defaultView?.removeEventListener("resize", this.#follow);
  }

  #add(target: Element, click: MouseEvent): void {
    if (this.#held.length >= FEEDBACK_LIMITS.morePicks) return;
    if (this.#held.some((held) => held.element === target)) return;
    // A canvas item is read from the board, not from an element, and is a pick of its own.
    if (isItemAt(this.#page, target, click)) return;
    const mark = make(this.#page, "div", "extra-mark");
    this.#mount.append(mark);
    this.#held.push({ element: target, pick: morePickOfElement(target), mark });
    this.#place(mark, target);
    if (this.#held.length === 1) {
      this.#page.defaultView?.addEventListener("scroll", this.#follow, true);
      this.#page.defaultView?.addEventListener("resize", this.#follow);
    }
  }

  /**
   * Takes a mark off the page with its exit: it fades over the swap beat and is removed when the
   * animation ends. With no animation (reduced motion, or a page that cannot animate) it goes at once.
   */
  #leave(mark: HTMLElement): void {
    mark.dataset["closing"] = "true";
    const running = typeof mark.getAnimations === "function" ? mark.getAnimations() : [];
    if (running.length === 0) return mark.remove();
    void Promise.allSettled(running.map((animation) => animation.finished)).then(() =>
      mark.remove()
    );
  }

  /**
   * The keyboard path to an extra pick: while picking, Enter on the page element that has focus
   * picks it, and Shift+Enter adds it to the thread, as a click and a Shift+click do. Answers the
   * click to hand to `pick` and the element, or null for any other key or a focus on nothing.
   */
  keyClick(event: KeyboardEvent): { readonly click: MouseEvent; readonly target: Element } | null {
    if (event.key !== "Enter" || event.altKey || event.ctrlKey || event.metaKey) return null;
    const focused = this.#page.activeElement;
    if (focused === null || focused === this.#page.body) return null;
    const box = focused.getBoundingClientRect();
    const click = new MouseEvent("click", {
      clientX: box.x + box.width / 2,
      clientY: box.y + box.height / 2,
      shiftKey: event.shiftKey,
    });
    return { click, target: focused };
  }

  #place(mark: HTMLElement, element: Element): void {
    const box = element.getBoundingClientRect();
    Object.assign(mark.style, {
      left: `${box.x}px`,
      top: `${box.y}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
  }

  /**
   * Keeps each mark over its element while the page scrolls or resizes.
   */
  readonly #follow = (): void => {
    for (const held of this.#held) this.#place(held.mark, held.element);
  };
}
