/**
 * @module
 * Where a key or clipboard event really came from (ADR-0566's addendum). A listener on the window
 * sees `event.target` retargeted to the host of any shadow root the event came out of, so a
 * textarea inside a tool's shadow root reads as a plain `div` and its letters would run the
 * board's shortcuts. `composedPath()` keeps the innermost element, and the rule here is read once
 * for every key listener: the origin is the first element of the composed path, and an event that
 * crossed a shadow root is foreign, because the app draws no shadow root of its own (a test under
 * `tools/tests` refuses any call that attaches one under `packages/` and `apps/`). The rule needs an open shadow root: for a closed one the composed
 * path stops at the host, so the event reads as the host's and is not foreign. A foreign
 * event is never the board's: no shortcut, no held key, no clipboard command and no type-to-edit
 * keeps it. A press outside the page (an iframe's) never reaches the window, so none is read.
 *
 * ```mermaid
 * flowchart LR
 *   EVENT["Event at the window"] --> PATH{"composedPath available?"}
 *   PATH -->|no| TARGET["event.target, not foreign"]
 *   PATH -->|yes| SHADOW{"A shadow root in the path?"}
 *   SHADOW -->|yes| FOREIGN["Foreign: the app ignores it"]
 *   SHADOW -->|no| ORIGIN["Origin: the first element"]
 * ```
 */
import { fallbackWhenExpected } from "@notorious/validation/errors";

/**
 * Reads one field of an event, or undefined when the event is not an object or reading it throws
 * a TypeError or a DOMException (a hostile getter, a revoked proxy, a cross-origin object); any
 * other failure is thrown on.
 */
function field(event: unknown, name: string): unknown {
  if (typeof event !== "object" || event === null) return undefined;
  try {
    return Reflect.get(event, name);
  } catch (error) {
    return fallbackWhenExpected(error, undefined, TypeError, DOMException);
  }
}

/**
 * The event's composed path, or an empty list when the event has none (a test's stand-in, or an
 * event whose `composedPath` is missing or throws).
 */
function pathOf(event: unknown): readonly unknown[] {
  const read = field(event, "composedPath");
  if (typeof read !== "function") return [];
  try {
    const path: unknown = Reflect.apply(read, event, []);
    return Array.isArray(path) ? path : [];
  } catch (error) {
    return fallbackWhenExpected(error, [], TypeError, DOMException);
  }
}

/**
 * The element the event started on, looking through shadow roots: the first entry of its composed
 * path, else `event.target`, else null.
 */
export function eventOrigin(event: unknown): EventTarget | null {
  const first = pathOf(event)[0];
  if (first instanceof EventTarget) return first;
  const target = field(event, "target");
  return target instanceof EventTarget ? target : null;
}

/**
 * Whether the event came out of a shadow root, which only a tool injected into the page draws.
 */
export function foreignEvent(event: unknown): boolean {
  if (typeof ShadowRoot === "undefined") return false;
  return pathOf(event).some((step) => step instanceof ShadowRoot);
}
