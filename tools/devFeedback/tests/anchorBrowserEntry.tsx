/// <reference lib="dom" />
/**
 * @module
 * The page the browser test of element anchoring loads: a small React app built with the dev
 * anchors, and the overlay's own capture, selector and multi-pick code. It is bundled by the test
 * and never imported by anything else. The test reaches it through `window.harness`.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { captureElement } from "../overlay/capture.ts";
import { ElementFinder } from "../overlay/pins.ts";
import { ExtraPicks } from "../overlay/multiPick.ts";

function Row({ label }: { label: string }) {
  return (
    <li>
      <button type="button">{label}</button>
    </li>
  );
}

function App() {
  const [count, setCount] = useState(0);
  const hostile = "x".repeat(900);
  return (
    <main>
      <h1>Count {count}</h1>
      <button type="button" id="bump" onClick={() => setCount(count + 1)}>Bump</button>
      <ul>
        {["a", "b", "c"].map((label) => <Row key={label} label={`${label}${count}`} />)}
      </ul>
      <input defaultValue="private words" />
      <div id="hostile">
        <svg>
          <path d="M0 0L10 10" />
        </svg>
        <p>{hostile}</p>
        {Array.from({ length: 40 }, (_, index) => <span key={index}>item {index}</span>)}
      </div>
    </main>
  );
}

const mount = document.createElement("div");
document.body.append(mount);
createRoot(mount).render(<App />);
const layer = document.createElement("div");
document.body.append(layer);
const extras = new ExtraPicks(document, layer);

/**
 * What the test reads from the page.
 */
const harness = {
  capture(selector: string, index: number) {
    const element = document.querySelectorAll(selector)[index];
    if (element === undefined) return null;
    const made = captureElement(element, { x: 1, y: 1 }, "");
    return { capture: made, matches: document.querySelectorAll(made.element.selector).length };
  },
  click(selector: string, index: number, shift: boolean) {
    const element = document.querySelectorAll(selector)[index];
    if (element === undefined) return null;
    const event = new MouseEvent("click", { clientX: 1, clientY: 1, shiftKey: shift });
    const made = extras.pick(element, event);
    return { done: made !== null, more: made?.more ?? null, marks: layer.childElementCount };
  },
  marks: () => layer.childElementCount,
  /**
   * Finds the element of a comment made on `selector` and `index` again with the real finder, after
   * the selector was replaced by one that matches nothing (a rebuilt page), and answers its text.
   */
  findAgain(selector: string, index: number, spoiled: string) {
    const element = document.querySelectorAll(selector)[index];
    if (element === undefined) return null;
    const made = captureElement(element, { x: 1, y: 1 }, "A comment");
    const view = {
      id: "fb-000001-abcdef",
      number: 1,
      status: "open" as const,
      generation: 0,
      receivedAt: "2026-12-06T10:00:00.000Z",
      kind: "comment" as const,
      text: "A comment",
      capture: { ...made, element: { ...made.element, selector: spoiled } },
      history: [],
      eventCount: 0,
    };
    const found = new ElementFinder(document, () => {}).find(view);
    return found === null ? null : found.textContent;
  },
  /**
   * The keyboard path: Shift+Enter on the focused element adds it, Enter completes the thread.
   */
  key(selector: string, index: number, shift: boolean) {
    const element = document.querySelectorAll<HTMLElement>(selector)[index];
    if (element === undefined) return null;
    element.focus();
    const event = new KeyboardEvent("keydown", { key: "Enter", shiftKey: shift });
    const click = extras.keyClick(event);
    if (click === null) return null;
    const made = extras.pick(click.target, click.click);
    return { done: made !== null, more: made?.more ?? null, marks: layer.childElementCount };
  },
};
Reflect.set(window, "harness", harness);
