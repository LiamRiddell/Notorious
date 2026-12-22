/// <reference lib="dom" />
/**
 * @module
 * Takes one comment's capture from a clicked element (ADR-0562): everything is read at the moment
 * of the click, so a later navigation never changes what was commented on. Nothing leaves the page
 * here; the transport sends the result.
 */
import type { FeedbackCapture } from "../schema.ts";
import {
  attributesOf,
  componentOf,
  componentTreeOf,
  nameOf,
  pageOf,
  roleOf,
  snippetOf,
  sourceOf,
  stylesOf,
  themeOf,
} from "./describe.ts";
import { snapshotOf } from "./snapshot.ts";
import { type ElementLike, selectorPath, type SelectorScope } from "./selector.ts";

/**
 * The selector scope of a live document.
 */
export function documentScope(document: Document): SelectorScope {
  return {
    matches: (selector) => {
      try {
        return [...document.querySelectorAll(selector)];
      } catch (error) {
        // A selector the browser cannot parse matches nothing; any other failure is not ours.
        if (!(error instanceof DOMException)) throw error;
        return [];
      }
    },
    escape: (name) => document.defaultView?.CSS?.escape(name) ?? name.replace(/[^\w-]/g, "\\$&"),
  };
}

/**
 * Rounds a pixel measure to one decimal, so a capture does not carry browser noise.
 */
function rounded(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Captures `element` and the comment about it. `pointer` is where the click landed in the viewport.
 */
export function captureElement(
  element: Element,
  pointer: { readonly x: number; readonly y: number },
  comment: string,
  now: Date = new Date(),
): FeedbackCapture {
  // Everything is read now, at the click, so a later change of page cannot alter the capture.
  const document = element.ownerDocument;
  const view = document.defaultView;
  const box = element.getBoundingClientRect();
  const role = roleOf(element);
  const name = nameOf(element);
  const component = componentOf(element);
  const source = sourceOf(element);
  const tree = componentTreeOf(element);
  const asLike: ElementLike = element;
  return {
    comment,
    capturedAt: now.toISOString(),
    page: pageOf(document),
    theme: themeOf(document),
    viewport: {
      width: view?.innerWidth ?? 0,
      height: view?.innerHeight ?? 0,
      pixelRatio: view?.devicePixelRatio ?? 1,
    },
    element: {
      selector: selectorPath(asLike, documentScope(document)),
      tag: element.tagName.toLowerCase(),
      ...(role === undefined ? {} : { role }),
      ...(name === undefined ? {} : { name }),
      snippet: snippetOf(element),
      box: {
        x: rounded(box.x),
        y: rounded(box.y),
        width: rounded(box.width),
        height: rounded(box.height),
      },
      pointer: { x: rounded(pointer.x), y: rounded(pointer.y) },
      attributes: attributesOf(element),
    },
    ...(component === undefined ? {} : { component }),
    ...(source === undefined ? {} : { source }),
    snapshot: snapshotOf(element),
    ...(tree.length > 1 ? { componentTree: tree } : {}),
    styles: stylesOf(element),
  };
}
