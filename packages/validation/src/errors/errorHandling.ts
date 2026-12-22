/**
 * @module
 *
 * How a catch says which failure it expects (ADR-0326). A catch handles an error by its class or
 * its code and throws the rest on, or hands it to the log; it never swallows it. When one kind of
 * failure is the answer a caller had ready (a file that is not there, text that is not JSON, a
 * clipboard the page may not use), the catch names that kind here, so the intent is in the code
 * and any other failure still reaches whoever handles it. Part of the slim errors module, so the
 * page can use it.
 */

/**
 * A kind of failure a catch expects: the class an expected error is an instance of, such as a
 * standard class (`NotFoundError`), a platform error (`SyntaxError`, `DOMException`) or one of
 * `Deno.errors` (`Deno.errors.NotFound`).
 */
export type ExpectedError = abstract new (...parts: never[]) => unknown;

/**
 * True when `error` is an instance of one of `expected`.
 */
export function isExpected(error: unknown, expected: readonly ExpectedError[]): boolean {
  return expected.some((kind) => error instanceof kind);
}

/**
 * Passes over `error` when it is one of `expected`, the failure the caller has an answer ready
 * for, and throws it on otherwise, so a catch that expects one kind of failure never swallows
 * another: `catch (error) { ignoreExpected(error, SyntaxError); return null; }`.
 */
export function ignoreExpected(error: unknown, ...expected: readonly ExpectedError[]): void {
  if (!isExpected(error, expected)) throw error;
}

/**
 * `fallback` when `error` is one of `expected`, and `error` thrown on otherwise: the handler of a
 * promise whose one expected failure has an answer,
 * `.catch((error) => fallbackWhenExpected(error, null, Deno.errors.NotFound))`.
 */
export function fallbackWhenExpected<Value>(
  error: unknown,
  fallback: Value,
  ...expected: readonly ExpectedError[]
): Value {
  if (!isExpected(error, expected)) throw error;
  return fallback;
}
