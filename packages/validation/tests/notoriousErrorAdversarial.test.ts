/**
 * @module
 *
 * Adversarial tests of good errors (ADR-0321): a cause chain 1,000 deep, a cyclic cause, an
 * error with prototype words as fields, a hostile message, a forged error from another thread,
 * a thrown proxy whose every trap throws, and an error thrown while handling an error. Each one
 * gives a right answer or an honest refusal, never a throw, and leaves `Object.prototype` alone.
 */
import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  ConflictError,
  InvalidOperationError,
  isNotoriousError,
  MAX_CAUSES_WALKED,
  MAX_ERROR_CAUSES,
  MAX_ERROR_FIELDS,
  MAX_ERROR_MESSAGE,
  NotoriousError,
  type NotoriousError as NotoriousErrorType,
  toNotoriousError,
  toWire,
  UnexpectedError,
} from "../errors.ts";
import {
  captureErrors,
  captureThrown,
  type ErrorScope,
  fromWire,
  MAX_UNROUTED_LINES,
  routeErrorLog,
  toLogEntry,
} from "../errorReports.ts";

/**
 * Runs `body` with every logged line kept, and answers them.
 */
function logged(body: () => void): string[] {
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    body();
  } finally {
    restore();
  }
  return lines;
}

/**
 * A proxy whose every trap throws, as hostile code could throw.
 */
function hostileProxy(): object {
  const fail = () => {
    throw new TypeError("trap");
  };
  return new Proxy({}, {
    get: fail,
    has: fail,
    ownKeys: fail,
    getPrototypeOf: fail,
    getOwnPropertyDescriptor: fail,
  });
}

Deno.test("a cause chain 1,000 deep is cut, counted and never overflows", () => {
  let cause: unknown = new RangeError("the root");
  for (let i = 0; i < 1_000; i++) cause = new Error(`link ${i}`, { cause });
  const error = new UnexpectedError({ code: "unexpected", message: "the top", cause });
  const wire = toWire(error);
  assertEquals(wire.causes?.length, MAX_ERROR_CAUSES);
  assertEquals(wire.causesLeftOut, 1_001 - MAX_ERROR_CAUSES);
  const back = fromWire(structuredClone(wire));
  assertEquals(toLogEntry(back).causesLeftOut, 1_001 - MAX_ERROR_CAUSES);
  assertEquals(toLogEntry(error).causes.length, MAX_ERROR_CAUSES);
});

Deno.test("a chain deeper than the walk is counted up to the walk", () => {
  let cause: unknown = "the root";
  for (let i = 0; i < MAX_CAUSES_WALKED + 50; i++) cause = new Error("link", { cause });
  const wire = toWire(new UnexpectedError({ code: "unexpected", message: "top", cause }));
  assertEquals(wire.causesLeftOut, MAX_CAUSES_WALKED - MAX_ERROR_CAUSES);
  assert(fromWire(wire).code === "unexpected");
});

Deno.test("a cyclic cause stops at the first link seen again", () => {
  const first = new Error("first");
  const second = new Error("second", { cause: first });
  Object.defineProperty(first, "cause", { value: second });
  const error = new UnexpectedError({ code: "unexpected", message: "loops", cause: first });
  assertEquals(toWire(error).causes?.map((link) => link.message), ["first", "second"]);
  const self = new UnexpectedError({ code: "unexpected", message: "itself" });
  Object.defineProperty(self, "cause", { value: self });
  assertEquals(toWire(self).causes, undefined);
});

Deno.test("prototype words as fields are left out, and the prototype is untouched", async () => {
  await expectPrototypeUntouched(() => {
    const context: Record<string, unknown> = { board: "b1" };
    for (const word of PROTOTYPE_WORDS) {
      Object.defineProperty(context, word, { value: { polluted: true }, enumerable: true });
    }
    const error = new InvalidOperationError({
      code: "board.refused",
      message: "no",
      context,
      parameters: context,
    });
    assertEquals(error.context, { board: "b1" });
    assertEquals(error.parameters, { board: "b1" });
    const wire = JSON.parse(JSON.stringify(toWire(error)));
    wire.context = JSON.parse('{"__proto__": {"polluted": true}, "board": "b1"}');
    const forged = fromWire(wire);
    assertEquals(forged.code, "wire.unreadable");
  });
});

Deno.test("a context keeps only safe facts, at most its limit", () => {
  const context: Record<string, unknown> = {
    board: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    count: 3,
    late: true,
    script: "<script>alert(1)</script>",
    lookAlike: "\u0430dmin",
    path: "C:\\Users\\sam",
    huge: "x".repeat(10_000),
    notFinite: Number.POSITIVE_INFINITY,
    nested: { a: 1 },
    "Bad Name": 1,
  };
  for (let i = 0; i < 40; i++) context[`extra${i}`] = i;
  const error = new InvalidOperationError({ code: "board.refused", message: "no", context });
  assertEquals(error.context["board"], "01ARZ3NDEKTSV4RRFFQ69G5FAV");
  assertEquals(error.context["count"], 3);
  assertEquals(error.context["late"], true);
  for (const name of ["script", "lookAlike", "path", "huge", "notFinite", "nested", "Bad Name"]) {
    assertFalse(Object.hasOwn(error.context, name), name);
  }
  assertEquals(Object.keys(error.context).length, MAX_ERROR_FIELDS);
});

Deno.test("a hostile message is cut and stripped of what could disguise it", () => {
  for (const edge of TEXT_EDGES) {
    const error = new UnexpectedError({ code: "unexpected", message: edge });
    assert(error.message.length <= MAX_ERROR_MESSAGE);
    assert(error.message.isWellFormed());
    for (const hidden of ["\u0000", "\u200B", "\u202E", "\uFEFF"]) {
      assertFalse(error.message.includes(hidden), JSON.stringify(hidden));
    }
    assertEquals(fromWire(toWire(error)).message, error.message);
  }
  const escape = new UnexpectedError({
    code: "unexpected",
    message: "red \u001b[31mtext\u001b[0m\r\nnext",
  });
  assertEquals(escape.message, "red  [31mtext [0m \nnext");
  // A message that is not text (only JavaScript could pass one) is the class's own, not a throw.
  const odd = Reflect.construct(UnexpectedError, [{ message: { toString: () => "x" } }]);
  assertEquals(odd.message, "Something unexpected was thrown.");
  assert(odd instanceof NotoriousError);
});

Deno.test("a forged error from another thread fails its schema and is said as unreadable", () => {
  const real = toWire(new ConflictError({ code: "vault.busy", message: "busy" }));
  const forgeries: unknown[] = [
    null,
    "notorious.error",
    { ...real, kind: "error" },
    { ...real, code: "vault.anything" },
    { ...real, code: "__proto__" },
    { ...real, part: "kernel" },
    // A claimed recovery is not part of the wire: the registry decides it.
    { ...real, recovery: "restart-app" },
    { ...real, severity: "fatal" },
    { ...real, name: "<img src=x onerror=alert(1)>" },
    { ...real, message: "x".repeat(MAX_ERROR_MESSAGE + 1) },
    {
      ...real,
      causes: Array.from({ length: MAX_ERROR_CAUSES + 1 }, () => ({ name: "E", message: "" })),
    },
    { ...real, causes: [{ name: "E", message: "", code: "made.up" }] },
    { ...real, causesLeftOut: -1 },
    hostileProxy(),
  ];
  for (const forged of forgeries) {
    const read = fromWire(forged, "board-worker");
    assertEquals(read.code, "wire.unreadable");
    assertEquals(read.part, "board-worker");
    assertEquals(read.severity, "refusal");
  }
});

Deno.test("a thrown proxy whose traps all throw is described, not thrown again", () => {
  const proxy = hostileProxy();
  const error = toNotoriousError(proxy, "core");
  assertEquals(error.code, "unexpected");
  assertMatch(error.message, /object was thrown/);
  assertEquals(toWire(error).causes?.[0]?.name, "Error");
  const getter = new Error("x");
  Object.defineProperty(getter, "message", {
    get: () => {
      throw new Error("no message for you");
    },
  });
  assertEquals(toNotoriousError(getter).message, "Error was thrown");
});

Deno.test("an error thrown while handling an error is logged too, once", () => {
  const lines = logged(() => {
    const error = captureThrown(new Error("first"), {
      part: "core",
      report: () => {
        throw new Error("the watchdog failed");
      },
    });
    assertEquals(error.code, "unexpected");
  });
  assertEquals(lines.length, 2);
  assertMatch(lines[0] ?? "", /first/);
  assertMatch(lines[1] ?? "", /the watchdog failed/);
});

Deno.test("a log that cannot be written keeps its lines for the next route", () => {
  const restore = routeErrorLog(() => {
    throw new Error("the disk is full");
  });
  try {
    captureThrown("lost?", { part: "process" });
  } finally {
    restore();
  }
  // The next route, the crash log opening again, takes the kept lines first.
  const kept = logged(() => {});
  assert(kept.some((line) => line.includes("lost?")), kept.join("\n"));
  assert(kept.some((line) => line.includes("the disk is full")));
  assertEquals(logged(() => {}), []);
});

Deno.test("no more lines are kept than the limit, the newest kept", () => {
  const restore = routeErrorLog(() => {
    throw new Error("still full");
  });
  try {
    for (let i = 0; i < MAX_UNROUTED_LINES; i++) captureThrown(`line ${i}`, { part: "process" });
  } finally {
    restore();
  }
  const kept = logged(() => {});
  assertEquals(kept.length, MAX_UNROUTED_LINES);
  assertMatch(kept.at(-1) ?? "", /still full/);
});

Deno.test("captureErrors logs and reports every error and rejection of a scope", () => {
  const target = new EventTarget();
  const scope: ErrorScope = target;
  const reported: NotoriousErrorType[] = [];
  const lines = logged(() => {
    const stop = captureErrors(scope, {
      part: "vault-worker",
      report: (error) => reported.push(error),
    });
    const failed = new ErrorEvent("error", { error: new Error("thrown"), cancelable: true });
    target.dispatchEvent(failed);
    const rejection = new Event("unhandledrejection", { cancelable: true });
    Object.defineProperty(rejection, "reason", { value: "rejected" });
    target.dispatchEvent(rejection);
    // Left to its runtime, the worker still ends, so its supervisor starts it again.
    assertFalse(failed.defaultPrevented);
    stop();
    target.dispatchEvent(new ErrorEvent("error", { error: new Error("after") }));
  });
  assertEquals(reported.map((error) => error.message), ["thrown", "rejected"]);
  assert(reported.every((error) => error.recovery === "restart-worker"));
  assertEquals(lines.length, 2);
});

Deno.test("a handled scope keeps running: its runtime's ending is prevented", () => {
  const target = new EventTarget();
  logged(() => {
    captureErrors(target, { part: "process", handled: true });
    const failed = new ErrorEvent("error", { message: "only a message", cancelable: true });
    target.dispatchEvent(failed);
    assert(failed.defaultPrevented);
  });
});

Deno.test("isNotoriousError never throws on what it is given", () => {
  assertFalse(isNotoriousError(hostileProxy()));
  assertFalse(isNotoriousError(null));
  assertFalse(isNotoriousError({ code: "vault.busy", name: "NotoriousError" }));
});
