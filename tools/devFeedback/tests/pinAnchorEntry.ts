/// <reference lib="dom" />
/**
 * @module
 * The page the browser test of pin re-attachment loads: the overlay's own capture and finder over
 * markup the test writes. Bundled by the test and never imported by anything else. The test reaches
 * it through `window.harness`.
 */
import { captureElement } from "../overlay/capture.ts";
import { ElementFinder, PinLayer } from "../overlay/pins.ts";
import type { FeedbackView } from "../schema.ts";

const finder = new ElementFinder(document, () => {});

const pinHost = document.createElement("div");
document.documentElement.append(pinHost);
const layer = new PinLayer(document, pinHost);

const harness = {
  /**
   * Draws the pin of `view` as the overlay does and answers, for each pin, whether it is hidden.
   */
  pinsHidden(view: FeedbackView): boolean[] {
    layer.element.isConnected || pinHost.append(layer.element);
    finder.invalidate();
    layer.render([view], { width: globalThis.innerWidth, height: globalThis.innerHeight });
    return [...layer.element.querySelectorAll<HTMLElement>(".pin")].map((pin) =>
      pin.hidden === true
    );
  },
  /**
   * Draws `markup` as the page's one view.
   */
  draw(markup: string): void {
    document.body.innerHTML = markup;
    finder.invalidate();
  },
  /**
   * A thread made on the element `selector` selects at `index`, as the overlay stores it; the
   * optional `change` rewrites the stored element the way a hostile or older file could.
   */
  thread(selector: string, index: number, change?: { selector?: string; tag?: string }): unknown {
    const element = document.querySelectorAll(selector)[index];
    if (element === undefined) return null;
    const made = captureElement(element, { x: 1, y: 1 }, "A comment");
    return {
      id: "fb-000001-abcdef",
      number: 1,
      status: "open",
      generation: 0,
      receivedAt: "2026-12-06T10:00:00.000Z",
      kind: "comment",
      text: "A comment",
      capture: { ...made, element: { ...made.element, ...change } },
      history: [],
      eventCount: 0,
    };
  },
  /**
   * The text of the element the finder gives for the thread, null when it gives none.
   */
  find(view: FeedbackView): string | null {
    finder.invalidate();
    return finder.find(view)?.textContent ?? null;
  },
  selectorOf(view: FeedbackView): string {
    return view.capture?.element.selector ?? "";
  },
};
Reflect.set(window, "harness", harness);
