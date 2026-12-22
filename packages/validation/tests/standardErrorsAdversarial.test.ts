/**
 * @module
 *
 * Adversarial tests of the standard error set (ADR-0321): a forged error from another thread,
 * prototype words as codes and as context, a code from another class or no class passed from
 * JavaScript, a name that claims another class, an oversized context and message, a hostile
 * thrown value and a cause chain 1,000 deep. Each gives a right answer or an honest refusal,
 * never a throw, and leaves `Object.prototype` alone.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  ArgumentOutOfRangeError,
  DisposedError,
  FormatError,
  InvalidOperationError,
  isNotoriousError,
  MAX_ERROR_CAUSES,
  MAX_ERROR_FIELDS,
  MAX_ERROR_MESSAGE,
  NotFoundError,
  TimeoutError,
  toWire,
  UnexpectedError,
} from "../errors.ts";
import { fromWire } from "../errorReports.ts";

Deno.test("a forged or unknown code comes back as wire.unreadable, a FormatError", () => {
  const real = toWire(new NotFoundError({ context: { what: "board" } }));
  const codes = [...PROTOTYPE_WORDS, "made.up", "", "item.not-found ", "ITEM.NOT-FOUND", 42, null];
  for (const code of codes) {
    const read = fromWire({ ...real, code }, "vault-worker");
    assert(read instanceof FormatError, String(code));
    assertFalse(read instanceof NotFoundError, String(code));
    assertEquals(read.code, "wire.unreadable");
    assertEquals(read.part, "vault-worker");
    assertEquals(read.severity, "refusal");
  }
  const badLink = { ...real, causes: [{ name: "IOError", message: "", code: "toString" }] };
  assertEquals(fromWire(badLink).code, "wire.unreadable");
});

Deno.test("the class read back comes from the code, never from the name the sender claims", () => {
  const real = toWire(new TimeoutError());
  const claimed = fromWire({ ...real, name: "UnexpectedError" });
  assert(claimed instanceof TimeoutError);
  assertFalse(claimed instanceof UnexpectedError);
  assertEquals(claimed.recovery, "retry");
  // A name that claims a class with a stronger recovery changes nothing the watchdog reads.
  const fatal = fromWire({ ...real, name: "CoreFailed", recovery: "restart-app" });
  assertEquals(fatal.code, "wire.unreadable");
  const markup = fromWire({ ...real, name: "<img src=x onerror=alert(1)>" });
  assertEquals(markup.code, "wire.unreadable");
});

Deno.test("a code from another class or none, passed from JavaScript, gives the default", () => {
  const given: unknown[] = [
    "argument.invalid",
    "vault.busy",
    "unexpected",
    ...PROTOTYPE_WORDS,
    42,
    null,
    { toString: () => "item.not-found" },
  ];
  for (const code of given) {
    // Only JavaScript could pass these; the types refuse them.
    const made: unknown = Reflect.construct(NotFoundError, [{ code }]);
    assert(made instanceof NotFoundError, String(code));
    assertEquals(made.code, "item.not-found");
    assert(fromWire(toWire(made)) instanceof NotFoundError);
  }
  // A child class keeps to its own codes, so it never reads back as its parent alone.
  const child: unknown = Reflect.construct(ArgumentOutOfRangeError, [{ code: "argument.invalid" }]);
  assert(child instanceof ArgumentOutOfRangeError);
  assertEquals(child.code, "argument.out-of-range");
  const disposed: unknown = Reflect.construct(DisposedError, [{ code: "operation.invalid" }]);
  assert(disposed instanceof DisposedError);
  assertEquals(disposed.code, "operation.disposed");
  // A message that is not text gives the class's default message, not a throw.
  const odd: unknown = Reflect.construct(NotFoundError, [{ message: { toString: () => "x" } }]);
  assert(odd instanceof NotFoundError);
  assertEquals(odd.message, new NotFoundError().message);
});

Deno.test("prototype words as context are left out, and the prototype is untouched", async () => {
  await expectPrototypeUntouched(() => {
    const context: Record<string, unknown> = { board: "b1" };
    for (const word of PROTOTYPE_WORDS) {
      Object.defineProperty(context, word, { value: { polluted: true }, enumerable: true });
    }
    const error = new InvalidOperationError({ context, parameters: context });
    assertEquals(error.context, { board: "b1" });
    assertEquals(error.parameters, { board: "b1" });
    const wire = JSON.parse(JSON.stringify(toWire(error)));
    wire.context = JSON.parse('{"__proto__": {"polluted": true}, "board": "b1"}');
    assert(fromWire(wire) instanceof FormatError);
  });
});

Deno.test("an oversized context and message are cut to their limits and still cross", () => {
  const context: Record<string, unknown> = {
    huge: "x".repeat(100_000),
    script: "<script>alert(1)</script>",
    lookAlike: "аdmin",
  };
  for (let i = 0; i < 1_000; i++) context[`field${i}`] = i;
  const error = new NotFoundError({ message: "y".repeat(1_000_000), context });
  assertEquals(Object.keys(error.context).length, MAX_ERROR_FIELDS);
  for (const name of ["huge", "script", "lookAlike"]) {
    assertFalse(Object.hasOwn(error.context, name));
  }
  assertEquals(error.message.length, MAX_ERROR_MESSAGE);
  const back = fromWire(structuredClone(toWire(error)));
  assert(back instanceof NotFoundError);
  assertEquals(back.context, error.context);
  assertEquals(back.message, error.message);
});

Deno.test("a hostile message is stripped of what could disguise it and still crosses", () => {
  for (const edge of TEXT_EDGES) {
    const error = new TimeoutError({ message: edge });
    assert(error.message.length <= MAX_ERROR_MESSAGE);
    assert(error.message.isWellFormed());
    for (const hidden of ["\u0000", "​", "‮", "﻿"]) {
      assertFalse(error.message.includes(hidden), JSON.stringify(hidden));
    }
    const back = fromWire(toWire(error));
    assert(back instanceof TimeoutError);
    assertEquals(back.message, error.message);
  }
});

Deno.test("UnexpectedError.from never throws on a hostile value", () => {
  const fail = () => {
    throw new TypeError("trap");
  };
  const proxy = new Proxy({}, { get: fail, has: fail, ownKeys: fail, getPrototypeOf: fail });
  const getter = new Error("x");
  Object.defineProperty(getter, "message", { get: fail });
  const hostile: unknown[] = [proxy, getter, Symbol("thrown"), 10n, () => 1, Object.create(null)];
  for (const value of hostile) {
    const error = UnexpectedError.from(value, "core");
    assert(error instanceof UnexpectedError);
    assertEquals(error.code, "unexpected");
    assertEquals(error.recovery, "restart-core");
    assert(fromWire(toWire(error)) instanceof UnexpectedError);
  }
});

Deno.test("a chain of standard errors 1,000 deep is cut and each link keeps its class", () => {
  let cause: unknown = new RangeError("the root");
  for (let i = 0; i < 1_000; i++) {
    cause = i % 2 === 0 ? new TimeoutError({ cause }) : new NotFoundError({ cause });
  }
  const top = new InvalidOperationError({ cause });
  const back = fromWire(structuredClone(toWire(top)));
  assert(back instanceof InvalidOperationError);
  let link: unknown = back.cause;
  let links = 0;
  while (isNotoriousError(link)) {
    assert(link instanceof NotFoundError || link instanceof TimeoutError);
    links += 1;
    link = link.cause;
  }
  assertEquals(links, MAX_ERROR_CAUSES);
});
