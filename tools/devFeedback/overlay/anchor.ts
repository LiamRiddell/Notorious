/// <reference lib="dom" />
/**
 * @module
 * Reads what identifies an element, from a live element and from a thread's capture, and answers
 * whether a found element is the thread's own (`confirmsAnchor` holds the rules). The pins and
 * design mode use it, so a stored selector that now selects a stranger finds nothing.
 */
import type { FeedbackCapture } from "../schema.ts";
import { type AnchorFacts, confirmsAnchor } from "./anchorConfirm.ts";
import { componentOf, nameOf, snippetOf, sourceOf } from "./describe.ts";

/**
 * True when the last step of `selector` ends in a handle only one element has on the page: an id
 * or a test id. The path builder writes those only for ids a person wrote (not generated ones).
 */
export function selectorEndsInHandle(selector: string): boolean {
  const last = selector.split(" > ").at(-1) ?? "";
  return /^(?:[A-Za-z][\w-]*)?(?:#[^\s[:>+~,]+|\[data-testid="[^"]*"\])(?:\[[^\]]*\])*$/.test(last);
}

/**
 * What identifies a live element: its tag, name, words, component and the place it was written.
 */
export function factsOfElement(element: Element): AnchorFacts {
  const component = componentOf(element)?.name;
  const source = sourceOf(element);
  return {
    tag: element.tagName.toLowerCase(),
    name: nameOf(element) ?? "",
    words: snippetOf(element),
    ...(component === undefined ? {} : { component }),
    ...(source === undefined ? {} : { source }),
  };
}

/**
 * What the capture stored about the element it was made on.
 */
export function factsOfCapture(capture: FeedbackCapture): AnchorFacts {
  return {
    tag: capture.element.tag,
    name: capture.element.name ?? "",
    words: capture.element.snippet,
    ...(capture.component === undefined ? {} : { component: capture.component.name }),
    ...(capture.source === undefined ? {} : { source: capture.source }),
  };
}

/**
 * True when `element`, found by the capture's selector or by its words, is the element the capture
 * was made on.
 */
export function confirmsCapture(element: Element, capture: FeedbackCapture): boolean {
  return confirmsAnchor(
    factsOfCapture(capture),
    factsOfElement(element),
    selectorEndsInHandle(capture.element.selector),
  );
}
