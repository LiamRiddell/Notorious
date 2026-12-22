/// <reference lib="dom" />
/**
 * @module
 * The chat's toast raise on the real page (#3169): `useToastClear` mounted with a bar at the foot of
 * the window, so the stack must be raised, and a button that lets the hook go, which the play
 * presses. The play checks the real wiring (`querySelector("[data-toast-stack]")` and a
 * `MutationObserver` on the body): the property is written on a stack made after the hook mounted
 * and on one made again after the page was reset, never on the page's root, and is gone, with the
 * observer disconnected, once the hook is released.
 */
import { type ReactNode, useState } from "react";
import { useToastClear } from "../../packages/plugin-ai-agent/src/chatLayerHooks.ts";
import { waitUntil } from "./editSteps.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The window's height the hook is told, and the bar's top in it: the bar rests 60 pixels from the
 * foot, so the stack must clear at least that.
 */
const WINDOW_HEIGHT = 800;
const BAR = { x: 300, y: 740, w: 680, h: 60 };

/**
 * The property the hook writes.
 */
const PROPERTY = "--toast-clear";

/**
 * The selector of the toast stack, as the app's toast layer marks it.
 */
const STACK = "[data-toast-stack]";

/**
 * What the counting observer records of each observer made while it stands in for the page's.
 */
interface Seen {
  disconnected: boolean;
  onBody: boolean;
}

/**
 * The observers made since `countObservers` ran, with whether each was disconnected and whether it
 * watches the body, as the hook's does.
 */
const seen: Seen[] = [];

/**
 * The observers that watch the body.
 */
function bodyObservers(): Seen[] {
  return seen.filter((each) => each.onBody);
}

/**
 * The page's own `MutationObserver`, kept to put back.
 */
let original: typeof MutationObserver | null = null;

/**
 * Stands a counting observer in for the page's until `restoreObservers` runs.
 */
function countObservers(): void {
  if (original !== null) return;
  const Real = MutationObserver;
  original = Real;
  globalThis.MutationObserver = class extends Real {
    readonly #record: Seen = { disconnected: false, onBody: false };
    constructor(callback: MutationCallback) {
      super(callback);
      seen.push(this.#record);
    }
    override observe(target: Node, options?: MutationObserverInit): void {
      // The hook's observer is the one that asks for the body's children and nothing deeper.
      const only = options !== undefined && options.childList === true &&
        options.subtree !== true && options.attributes !== true;
      if (target === document.body && only) this.#record.onBody = true;
      super.observe(target, options);
    }
    override disconnect(): void {
      this.#record.disconnected = true;
      super.disconnect();
    }
  };
}

/**
 * Puts the page's own `MutationObserver` back.
 */
function restoreObservers(): void {
  if (original !== null) globalThis.MutationObserver = original;
  original = null;
}

/**
 * Holds the toast raise for as long as it is drawn.
 */
function Holder(): ReactNode {
  useToastClear(BAR, WINDOW_HEIGHT);
  return null;
}

/**
 * The story takes no arguments.
 */
export interface ToastClearArgs {
  readonly held?: boolean;
}

/**
 * The story's page: the hook held, and a button that lets it go.
 */
export function ToastClearStory(_args: ToastClearArgs): ReactNode {
  const [held, setHeld] = useState(true);
  // The observers are counted from before the hook's effect makes its own.
  useState(() => {
    countObservers();
    return null;
  });
  return (
    <div>
      {held ? <Holder /> : null}
      <button type="button" data-release="" onClick={() => setHeld(false)}>
        Let go
      </button>
    </div>
  );
}

/**
 * A new toast stack on the body, as the app's toast layer makes its one.
 */
function madeStack(): HTMLElement {
  const stack = document.createElement("div");
  stack.dataset["toastStack"] = "";
  document.body.append(stack);
  return stack;
}

/**
 * The property on `element`, as the page reads it.
 */
function clearOn(element: HTMLElement): string {
  return element.style.getPropertyValue(PROPERTY);
}

/**
 * The hook writes the raise on the toast stack made after it mounted, on the one made again after
 * the page was reset, never on the root, and lets go of both the property and the observer when it
 * is released.
 */
export async function toastClearFollowsTheStack(): Promise<void> {
  try {
    for (const stale of document.querySelectorAll(STACK)) stale.remove();
    await animationFrames(2);
    const root = document.documentElement;
    expectEqual(clearOn(root), "", "nothing on the root with no stack yet");
    expectTrue(
      bodyObservers().some((each) => !each.disconnected),
      "the hook watches the page for a stack",
    );
    // The first toast makes the stack: the property is written on it.
    const first = madeStack();
    await waitUntil(() => clearOn(first) !== "", "the raise on the first stack");
    expectTrue(Number.parseFloat(clearOn(first)) >= BAR.h, "the stack clears the bar");
    expectEqual(clearOn(root), "", "nothing on the root");
    // The page is reset: the stack goes and a new one is made, which gets the raise.
    first.remove();
    const second = madeStack();
    await waitUntil(() => clearOn(second) !== "", "the raise on the stack made again");
    expectEqual(clearOn(root), "", "still nothing on the root");
    // Released: the property goes and every observer the hook made is disconnected.
    const button = document.querySelector<HTMLElement>("[data-release]");
    if (button === null) throw new StoryCheckError("the button that lets the hook go");
    button.click();
    await waitUntil(() => clearOn(second) === "", "the raise taken off the stack");
    expectTrue(bodyObservers().length > 0, "the hook made an observer on the body");
    expectTrue(bodyObservers().every((each) => each.disconnected), "the observer is disconnected");
    // A stack made after the release is left alone.
    const third = madeStack();
    await animationFrames(4);
    expectEqual(clearOn(third), "", "nothing written after the release");
    second.remove();
    third.remove();
  } finally {
    restoreObservers();
  }
}
