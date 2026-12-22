/**
 * @module
 * Reads the functions the desktop app binds on `window.bindings`. The runtime's `bindings` is a
 * proxy whose `typeof` may be "function" rather than "object", so both are accepted, and each
 * bound function is called on `bindings` itself, as the page would call it directly.
 */

/**
 * A function the shell bound for the page. It answers whatever the shell answers, usually a
 * promise.
 */
export type BoundFunction = (...values: readonly unknown[]) => unknown;

/**
 * The function bound as `bindings.<name>` on `scope`, or undefined when the page is not inside
 * the app or the name is not bound.
 */
export function boundFunction(scope: unknown, name: string): BoundFunction | undefined {
  // A name every object or function inherits, such as `toString`, is never a binding.
  if (name in Object.prototype || name in Function.prototype) return undefined;
  try {
    if (!isReadable(scope)) return undefined;
    const bindings: unknown = Reflect.get(scope, "bindings");
    if (!isReadable(bindings)) return undefined;
    const bound: unknown = Reflect.get(bindings, name);
    if (typeof bound !== "function") return undefined;
    return (...values) => Reflect.apply(bound, bindings, values);
  } catch (error) {
    // A getter that throws leaves the page outside the app rather than stopping it, and what it
    // threw goes to the watchdog, which holds the bindings it found before.
    reportError(error);
    return undefined;
  }
}

/**
 * Whether a value can hold properties: an object or a function, never null.
 */
function isReadable(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}
