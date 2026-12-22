/**
 * @module
 *
 * Unit tests of the standard error set (ADR-0321): each class takes its default code, part,
 * severity, recovery and message from the registry, keeps what it is given, extends the classes
 * it names, and comes back from the wire as the same class, through structured clone, with its
 * code, context and cause chain; a code more specific than the default is kept, and
 * `UnexpectedError.from` wraps anything thrown that is not a NotoriousError.
 */
import { assert, assertEquals, assertFalse, assertStrictEquals } from "@std/assert";
import {
  ArgumentError,
  ArgumentOutOfRangeError,
  CanceledError,
  ConflictError,
  DisposedError,
  type ErrorCode,
  errorCodeNames,
  errorMessageKey,
  type ErrorRecovery,
  type ErrorSeverity,
  FormatError,
  InvalidOperationError,
  IOError,
  isCodeOf,
  isNotoriousError,
  LimitExceededError,
  NotFoundError,
  NotImplementedError,
  NotoriousError,
  type NotoriousErrorOptions,
  NotSupportedError,
  RECOVERY_BY_PART,
  STANDARD_ERRORS,
  standardClassOf,
  type StandardErrorName,
  TimeoutError,
  toNotoriousError,
  toWire,
  UnauthorizedError,
  UnexpectedError,
} from "../errors.ts";
import { fromWire, toLogEntry } from "../errorReports.ts";

/**
 * Any standard class, as `instanceof` reads it.
 */
type AnyClass = new (options: never) => NotoriousError;

/**
 * One standard class and what it should declare by default.
 */
interface Expected {
  readonly name: StandardErrorName;
  readonly Class: AnyClass;
  readonly make: (options?: NotoriousErrorOptions) => NotoriousError;
  readonly code: ErrorCode;
  readonly severity: ErrorSeverity;
  readonly recovery: ErrorRecovery;
  readonly parents: readonly AnyClass[];
}

/**
 * Every standard class, written out here rather than read from the registry, so a default that
 * changes is a failing test.
 */
const EXPECTED: readonly Expected[] = [
  refusal(
    "ArgumentError",
    ArgumentError,
    (options) => new ArgumentError(options),
    "argument.invalid",
  ),
  {
    ...refusal(
      "ArgumentOutOfRangeError",
      ArgumentOutOfRangeError,
      (options) => new ArgumentOutOfRangeError(options),
      "argument.out-of-range",
    ),
    parents: [ArgumentError],
  },
  refusal(
    "InvalidOperationError",
    InvalidOperationError,
    (options) => new InvalidOperationError(options),
    "operation.invalid",
  ),
  {
    ...refusal(
      "DisposedError",
      DisposedError,
      (options) => new DisposedError(options),
      "operation.disposed",
    ),
    parents: [InvalidOperationError],
  },
  refusal(
    "NotFoundError",
    NotFoundError,
    (options) => new NotFoundError(options),
    "item.not-found",
  ),
  refusal(
    "NotSupportedError",
    NotSupportedError,
    (options) => new NotSupportedError(options),
    "operation.not-supported",
  ),
  refusal(
    "NotImplementedError",
    NotImplementedError,
    (options) => new NotImplementedError(options),
    "operation.not-implemented",
  ),
  retry(
    "TimeoutError",
    TimeoutError,
    (options) => new TimeoutError(options),
    "operation.timed-out",
  ),
  refusal(
    "CanceledError",
    CanceledError,
    (options) => new CanceledError(options),
    "operation.canceled",
  ),
  refusal(
    "UnauthorizedError",
    UnauthorizedError,
    (options) => new UnauthorizedError(options),
    "access.denied",
  ),
  refusal("FormatError", FormatError, (options) => new FormatError(options), "data.malformed"),
  retry("IOError", IOError, (options) => new IOError(options), "io.failed"),
  retry("ConflictError", ConflictError, (options) => new ConflictError(options), "write.conflict"),
  refusal(
    "LimitExceededError",
    LimitExceededError,
    (options) => new LimitExceededError(options),
    "limit.exceeded",
  ),
  {
    name: "UnexpectedError",
    Class: UnexpectedError,
    make: (options) => new UnexpectedError(options),
    code: "unexpected",
    severity: "recoverable",
    recovery: RECOVERY_BY_PART.process,
    parents: [],
  },
];

/**
 * A standard class expected to be an honest no with no recovery.
 */
function refusal(
  name: StandardErrorName,
  Class: AnyClass,
  make: Expected["make"],
  code: ErrorCode,
): Expected {
  return { name, Class, make, code, severity: "refusal", recovery: "none", parents: [] };
}

/**
 * A standard class expected to be recovered from by trying again.
 */
function retry(
  name: StandardErrorName,
  Class: AnyClass,
  make: Expected["make"],
  code: ErrorCode,
): Expected {
  return { name, Class, make, code, severity: "recoverable", recovery: "retry", parents: [] };
}

Deno.test("every standard class takes its defaults from the registry", () => {
  assertEquals(
    EXPECTED.map((expected) => expected.name).sort(),
    Object.keys(STANDARD_ERRORS).sort(),
  );
  for (const expected of EXPECTED) {
    const error = expected.make();
    assertEquals(error.name, expected.name);
    assertEquals(error.code, expected.code, expected.name);
    assertEquals(error.part, "process", expected.name);
    assertEquals(error.severity, expected.severity, expected.name);
    assertEquals(error.recovery, expected.recovery, expected.name);
    assertEquals(error.messageKey, errorMessageKey(expected.code));
    assert(error.message.length > 0, expected.name);
    assertEquals(standardClassOf(expected.code), expected.name);
    assertEquals(error.context, {});
    assertEquals(error.cause, undefined);
  }
});

Deno.test("every standard class extends NotoriousError, Error and the classes it names", () => {
  for (const expected of EXPECTED) {
    const error = expected.make();
    assert(error instanceof expected.Class, expected.name);
    assert(error instanceof NotoriousError, expected.name);
    assert(error instanceof Error, expected.name);
    for (const parent of expected.parents) assert(error instanceof parent, expected.name);
    const others = EXPECTED.filter((other) =>
      other.Class !== expected.Class && !expected.parents.includes(other.Class)
    );
    for (const other of others) assertFalse(error instanceof other.Class, other.name);
  }
  assertEquals(STANDARD_ERRORS.ArgumentOutOfRangeError, "ArgumentError");
  assertEquals(STANDARD_ERRORS.DisposedError, "InvalidOperationError");
});

Deno.test("a standard error keeps the message, part, context, parameters and cause it is given", () => {
  const cause = new TypeError("the disk said no");
  for (const expected of EXPECTED) {
    const error = expected.make({
      part: "vault-worker",
      context: { board: "b1", count: 3 },
      parameters: { name: "Japan trip" },
      cause,
    });
    assertEquals(error.part, "vault-worker");
    assertEquals(error.context, { board: "b1", count: 3 });
    assertEquals(error.parameters, { name: "Japan trip" });
    assertStrictEquals(error.cause, cause);
  }
  assertEquals(new NotFoundError({ message: "no board b1" }).message, "no board b1");
  assertEquals(new NotFoundError({ message: "" }).message, "");
  // Only `unexpected` takes its recovery from the part it came from.
  assertEquals(new UnexpectedError({ part: "board-worker" }).recovery, "restart-worker");
  assertEquals(new UnexpectedError({ part: "page" }).recovery, "reload-page");
  assertEquals(new TimeoutError({ part: "page" }).recovery, "retry");
});

Deno.test("each standard class comes back from the wire as the same class", () => {
  for (const expected of EXPECTED) {
    const error = expected.make({
      part: "board-worker",
      context: { board: "b1" },
      cause: new IOError({ context: { bytes: 12 }, cause: new RangeError("deep") }),
    });
    const back = fromWire(structuredClone(toWire(error)), "core");
    assert(back instanceof expected.Class, expected.name);
    for (const parent of expected.parents) assert(back instanceof parent, expected.name);
    assertEquals(back.name, expected.name);
    assertEquals(back.code, error.code);
    assertEquals(back.part, "board-worker");
    assertEquals(back.severity, error.severity);
    assertEquals(back.recovery, error.recovery);
    assertEquals(back.message, error.message);
    assertEquals(back.context, { board: "b1" });
    // The chain's links come back as their own classes too.
    assert(back.cause instanceof IOError, expected.name);
    assertEquals(back.cause.context, { bytes: 12 });
    assert(back.cause.cause instanceof UnexpectedError, expected.name);
    assertEquals(back.cause.cause.name, "RangeError");
    assertEquals(toLogEntry(back).causes.length, 2);
  }
});

Deno.test("a place may name a more specific code registered to the same class", () => {
  const unreadable = new FormatError({ code: "wire.unreadable", message: "a chunk did not read" });
  assertEquals(unreadable.code, "wire.unreadable");
  assertEquals(unreadable.part, "core");
  assertEquals(unreadable.severity, "refusal");
  const back = fromWire(toWire(unreadable));
  assert(back instanceof FormatError);
  assertEquals(back.code, "wire.unreadable");
  // A parent class may raise its child's code; the code decides the class read back, which
  // still extends the class that raised it.
  const range = new ArgumentError({ code: "argument.out-of-range" });
  assertEquals(range.code, "argument.out-of-range");
  const rangeBack = fromWire(toWire(range));
  assert(rangeBack instanceof ArgumentOutOfRangeError);
  assert(rangeBack instanceof ArgumentError);
});

Deno.test("a domain error extending a standard class keeps its name across the wire", () => {
  /**
   * A domain error, as a package declares one over the closest standard class.
   */
  class LockHeldForTest extends InvalidOperationError {
    constructor() {
      super({ message: "the block is held by another writer", context: { block: "b1" } });
      this.name = "LockHeldForTest";
    }
  }
  const error = new LockHeldForTest();
  assertEquals(error.code, "operation.invalid");
  const back = fromWire(toWire(error));
  assert(back instanceof InvalidOperationError);
  assertFalse(back instanceof DisposedError);
  assertEquals(back.name, "LockHeldForTest");
  assertEquals(back.context, { block: "b1" });
});

Deno.test("every code is registered to a standard class and comes back as it (ADR-0326)", () => {
  const back = fromWire(toWire(new ConflictError({ code: "vault.busy", message: "busy" })));
  assertEquals(back.code, "vault.busy");
  assertEquals(standardClassOf("vault.busy"), "ConflictError");
  assert(back instanceof ConflictError);
  // The codes the watchdogs raise belong to a class too: none comes back as the base alone.
  for (const code of errorCodeNames()) {
    const name = standardClassOf(code);
    assert(Object.hasOwn(STANDARD_ERRORS, name), code);
  }
});

Deno.test("UnexpectedError.from returns a NotoriousError as it is and wraps anything else", () => {
  // A NotoriousError of any class is handed back unchanged, whatever part is asked for.
  const typed = new NotFoundError();
  assertStrictEquals(UnexpectedError.from(typed), typed);
  const plain = new ConflictError({ code: "vault.busy", message: "busy" });
  assertStrictEquals(UnexpectedError.from(plain, "page"), plain);
  // A foreign error keeps its message and is the cause, from the part it came from.
  const thrown = new TypeError("not a function");
  const wrapped = UnexpectedError.from(thrown, "search-worker");
  assert(wrapped instanceof UnexpectedError);
  assertEquals(wrapped.code, "unexpected");
  assertEquals(wrapped.part, "search-worker");
  assertEquals(wrapped.recovery, "restart-worker");
  assertEquals(wrapped.message, "not a function");
  assertStrictEquals(wrapped.cause, thrown);
  const cases: readonly [unknown, string][] = [
    ["a plain text", "a plain text"],
    [null, "a null was thrown"],
    [undefined, "a undefined was thrown"],
    [42, "a number was thrown"],
    [{ message: "not an error" }, "a object was thrown"],
    [new Error(""), "Error was thrown"],
  ];
  for (const [value, message] of cases) {
    const error = UnexpectedError.from(value);
    assert(error instanceof UnexpectedError, message);
    assertEquals(error.message, message);
    assertEquals(error.part, "process");
    assertStrictEquals(error.cause, value);
  }
  assert(toNotoriousError("x") instanceof UnexpectedError);
});

Deno.test("a catch tells a standard error apart by its class or its code, on any thread", () => {
  const sent = toWire(new NotFoundError({ context: { what: "board" } }));
  const caught: unknown = fromWire(structuredClone(sent));
  assert(caught instanceof NotFoundError);
  assert(isNotoriousError(caught, "item.not-found"));
  assertFalse(isNotoriousError(caught, "io.failed"));
  if (isNotoriousError(caught, "item.not-found")) {
    const code: "item.not-found" = caught.code;
    assertEquals(code, "item.not-found");
  }
});

Deno.test("isCodeOf names the codes a standard class may raise", () => {
  assert(isCodeOf("item.not-found", "NotFoundError"));
  assert(isCodeOf("wire.unreadable", "FormatError"));
  assert(isCodeOf("argument.out-of-range", "ArgumentError"));
  assert(isCodeOf("operation.disposed", "InvalidOperationError"));
  assertFalse(isCodeOf("argument.invalid", "ArgumentOutOfRangeError"));
  assertFalse(isCodeOf("item.not-found", "IOError"));
  assertFalse(isCodeOf("vault.busy", "NotFoundError"));
  for (const word of ["__proto__", "toString", "constructor", "", "made.up"]) {
    assertFalse(isCodeOf(word, "NotFoundError"), word);
  }
  // Every standard class has its codes in the registry, and every class a code names is one.
  for (const expected of EXPECTED) {
    assert(errorCodeNames().some((code) => isCodeOf(code, expected.name)), expected.name);
  }
  for (const code of errorCodeNames()) {
    const name = standardClassOf(code);
    assert(name === undefined || Object.hasOwn(STANDARD_ERRORS, name), code);
  }
});
