/**
 * @module
 * What an export's failure carries to the page (#1735, ADR-0321): its finer reason as the reply's
 * `problem`, never the English message as the person's words. A person's Cancel reaches the page
 * as `canceled`, so the dialog says the neutral line and not a failure; a full drive, a refused
 * picture and the rest carry their reason; every other error carries none.
 */
import { assertEquals } from "@std/assert";
import { CORE_SERVER_SCHEMAS } from "@notorious/protocol";
import { EXPORT_PROBLEMS } from "@notorious/protocol/exportProblems";
import {
  ArgumentError,
  CanceledError,
  IOError,
  LimitExceededError,
} from "@notorious/validation/errors";
import { exportProblemOf, refusalOf } from "../src/pageBridge.ts";
import { PictureRefusal } from "../src/exportPicture.ts";

/**
 * The problem of the refusal reply `error` becomes, read back through the protocol's own schema
 * as the page reads it.
 */
function problemOf(error: unknown): string | null {
  const reply = refusalOf(1, error);
  const read = CORE_SERVER_SCHEMAS.refused.read(reply, "reply");
  return read.error.problem;
}

Deno.test("a person's Cancel reaches the page as the canceled problem, by its class not its words", () => {
  assertEquals(problemOf(new CanceledError({ message: "stopped" })), EXPORT_PROBLEMS.canceled);
  // A look-alike message or code on another class is no cancel.
  assertEquals(problemOf(new IOError({ message: "operation.canceled" })), null);
  assertEquals(problemOf(new Error("operation.canceled")), null);
});

Deno.test("a full drive carries no_space and every picture refusal its own reason", () => {
  assertEquals(
    problemOf(new LimitExceededError({ code: "export.no-space", message: "The drive is full" })),
    EXPORT_PROBLEMS.noSpace,
  );
  for (const reason of ["no_board", "missing", "too_large", "invalid", "rate_limited"]) {
    assertEquals(problemOf(new PictureRefusal(reason, "words")), reason);
  }
});

Deno.test("an unknown refusal reason, a plain error and a prototype name carry no problem", () => {
  for (const reason of ["__proto__", "constructor", "toString", "NO_SPACE", "no space", ""]) {
    assertEquals(problemOf(new PictureRefusal(reason, "words")), null, reason);
  }
  assertEquals(
    problemOf(new ArgumentError({ message: "arguments.area.w must be positive" })),
    null,
  );
  assertEquals(problemOf(new TypeError("boom")), null);
  assertEquals(problemOf("refused"), null);
  assertEquals(problemOf(null), null);
});

Deno.test("the problem fits the wire: lower case letters and underscores only", () => {
  for (const problem of Object.values(EXPORT_PROBLEMS)) {
    assertEquals(/^[a-z_]{1,64}$/.test(problem), true, problem);
  }
  assertEquals(exportProblemOf(new CanceledError({ message: "x" })), "canceled");
});

Deno.test("the English message still goes with the reply for the log, cut to its limit", () => {
  const reply = refusalOf(7, new CanceledError({ message: "x".repeat(2000) }));
  const read = CORE_SERVER_SCHEMAS.refused.read(reply, "reply");
  assertEquals(read.error.message.length <= 500, true);
  assertEquals(read.id, 7);
});

/**
 * The facts of the refusal reply `error` becomes, read back through the protocol's own schema as
 * the page reads it.
 */
function factsOf(error: unknown): Readonly<Record<string, number>> | undefined {
  return CORE_SERVER_SCHEMAS.refused.read(refusalOf(1, error), "reply").error.facts;
}

Deno.test("a full drive carries the two sizes it measured as facts, numbers only (#2991)", () => {
  const full = new LimitExceededError({
    code: "export.no-space",
    message: "The drive is full",
    context: { needed: 240 * 1024 ** 2, free: 120 * 1024 ** 2 },
  });
  assertEquals(factsOf(full), { needed: 240 * 1024 ** 2, free: 120 * 1024 ** 2 });
});

Deno.test("a refusal with no numbers in its context carries no facts", () => {
  assertEquals(
    factsOf(new LimitExceededError({ code: "export.no-space", message: "full" })),
    undefined,
  );
  assertEquals(factsOf(new TypeError("boom")), undefined);
  assertEquals(factsOf("refused"), undefined);
  assertEquals(factsOf(null), undefined);
});

Deno.test("hostile: only safe numbers reach the facts, never text, nesting, negatives or prototype names", () => {
  const hostile = new LimitExceededError({
    code: "export.no-space",
    message: "full",
    context: {
      needed: 10,
      free: -5,
      note: "C:\Users\someone\Secret plan",
      nested: { deep: 1 },
      nan: Number.NaN,
      huge: Number.POSITIVE_INFINITY,
      constructor: 3,
      "bad name": 4,
      ok1: 1,
    },
  });
  const facts = factsOf(hostile) ?? {};
  assertEquals(Object.keys(facts).sort(), ["needed", "ok1"]);
  for (const value of Object.values(facts)) assertEquals(typeof value, "number");
  const many = Object.fromEntries(Array.from({ length: 20 }, (_value, at) => [`n${at}`, at]));
  const kept = factsOf(new LimitExceededError({ message: "x", context: many })) ?? {};
  assertEquals(Object.keys(kept).length, 8);
});
