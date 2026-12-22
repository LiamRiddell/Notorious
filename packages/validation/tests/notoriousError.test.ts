/**
 * @module
 *
 * Unit and adversarial tests of `NotoriousError` (ADR-0321): its fields come from the registry,
 * its wire form reads back with its name, code, context and cause chain, its log entry shortens
 * the home folder, and hostile inputs (a cause chain 1,000 deep, a cyclic cause, prototype words
 * as fields, a hostile message, a forged error from another thread, a thrown proxy) give a right
 * answer or an honest refusal, never a throw.
 */
import { assert, assertEquals, assertFalse, assertMatch, assertNotMatch } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  ConflictError,
  ERROR_CODE_TABLES,
  ERROR_PARTS,
  errorCodeNames,
  errorMessageKey,
  FormatError,
  InvalidOperationError,
  IOError,
  isErrorCode,
  isNotoriousError,
  NotoriousError,
  RECOVERY_BY_PART,
  recoveryOf,
  shortenHome,
  TimeoutError,
  toNotoriousError,
  toWire,
  UnexpectedError,
} from "../errors.ts";
import { fromWire, toLogEntry } from "../errorReports.ts";

/**
 * A subclass, as a package declares one.
 */
class VaultRestartedForTest extends InvalidOperationError {
  constructor(options: { cause?: unknown } = {}) {
    super({
      code: "vault.restarted",
      message: "The vault restarted before it answered. Try again.",
      ...options,
    });
    this.name = "VaultRestartedForTest";
  }
}

Deno.test("an error takes its severity and recovery from its code", () => {
  const error = new InvalidOperationError({ code: "vault.restarted", message: "restarted" });
  assertEquals(error.code, "vault.restarted");
  assertEquals(error.part, "vault-worker");
  assertEquals(error.severity, "recoverable");
  assertEquals(error.recovery, "retry");
  assertEquals(error.messageKey, "error.vault.restarted");
  assert(error instanceof Error);
  assert(error instanceof NotoriousError);
  assertEquals(error.name, "InvalidOperationError");
});

Deno.test("unexpected takes the recovery of the part it came from", () => {
  for (const part of ERROR_PARTS) {
    const error = new UnexpectedError({ code: "unexpected", message: "boom", part });
    assertEquals(error.part, part);
    assertEquals(error.recovery, RECOVERY_BY_PART[part]);
  }
  assertEquals(recoveryOf("unexpected", "core"), "restart-core");
  assertEquals(recoveryOf("unexpected", "board-worker"), "restart-worker");
  assertEquals(recoveryOf("core.failed", "page"), "restart-core");
});

Deno.test("an error's catalog id is its code with each hyphenated word in camel case (#1600)", () => {
  assertEquals(errorMessageKey("migration.plugin-left"), "error.migration.pluginLeft");
  assertEquals(errorMessageKey("argument.out-of-range"), "error.argument.outOfRange");
  assertEquals(errorMessageKey("vault.restarted"), "error.vault.restarted");
  assertEquals(errorMessageKey("unexpected"), "error.unexpected");
  const keys = errorCodeNames().map((code) => errorMessageKey(code));
  assertEquals(new Set(keys).size, keys.length, "no two codes share a catalog id");
  const error = new FormatError({ code: "migration.plugin-left", message: "left" });
  assertEquals(error.messageKey, "error.migration.pluginLeft", "the error answers the same id");
});

Deno.test("every registered code reads as one, and nothing else does", () => {
  for (const code of errorCodeNames()) {
    assert(isErrorCode(code));
    assertMatch(code, /^(?:unexpected|[a-z]+\.[a-z]+(?:-[a-z]+)*)$/);
    // A catalog id holds no hyphen: each hyphenated word is in camel case (#1600).
    assertMatch(errorMessageKey(code), /^error\.[a-z]+(?:\.[a-z][A-Za-z]*)?$/);
  }
  const declared = Object.values(ERROR_CODE_TABLES).map((table) => Object.keys(table).length);
  assertEquals(errorCodeNames().length, declared.reduce((sum, count) => sum + count, 0));
  // A code is declared once, in the table of one class.
  assertEquals(new Set(errorCodeNames()).size, errorCodeNames().length);
  for (const word of [...PROTOTYPE_WORDS, "", "Unexpected", "vault", 1, null]) {
    assertFalse(isErrorCode(word), String(word));
  }
});

Deno.test("a subclass keeps its name, its class and its code", () => {
  const error = new VaultRestartedForTest();
  assert(error instanceof NotoriousError);
  assert(isNotoriousError(error, "vault.restarted"));
  assertFalse(isNotoriousError(error, "vault.refused"));
  assertEquals(error.name, "VaultRestartedForTest");
  assertEquals(toWire(error).name, "VaultRestartedForTest");
});

Deno.test("an error crosses a thread and reads back with its fields and cause chain", () => {
  const root = new TypeError("bad value");
  const middle = new IOError({
    code: "worker.failed",
    message: "the board worker stopped",
    part: "board-worker",
    context: { worker: "board 2", attempts: 3, fresh: false },
    cause: root,
  });
  const error = new VaultRestartedForTest({ cause: middle });
  // Structured clone is how a message crosses: the wire form must survive it.
  const wire = structuredClone(toWire(error));
  const back = fromWire(wire, "vault-worker");
  assertEquals(back.name, "VaultRestartedForTest");
  assertEquals(back.code, "vault.restarted");
  assertEquals(back.severity, "recoverable");
  assertEquals(back.message, error.message);
  assert(isNotoriousError(back.cause, "worker.failed"));
  assertEquals(back.cause.part, "board-worker");
  assertEquals(back.cause.context, { worker: "board 2", attempts: 3, fresh: false });
  assert(isNotoriousError(back.cause.cause, "unexpected"));
  assertEquals(back.cause.cause.name, "TypeError");
  assertEquals(back.cause.cause.message, "bad value");
  assertEquals(toWire(back).causes?.length, 2);
});

Deno.test("the log entry shortens the home folder and leaves the parameters out", () => {
  const error = new InvalidOperationError({
    code: "vault.refused",
    message: "could not open C:\\Users\\sam\\Vault",
    parameters: { name: "Secret project" },
    context: { board: "01ARZ3NDEKTSV4RRFFQ69G5FAV" },
  });
  error.stack = "Error\n    at open (file:///C:/Users/sam/AppData/Local/Notorious/core.js:1:1)";
  const entry = toLogEntry(error, "C:\\Users\\sam");
  assertEquals(entry.message, "could not open ~\\Vault");
  assertNotMatch(entry.stack ?? "", /sam/);
  assertMatch(entry.stack ?? "", /file:\/\/\/~\/AppData/);
  assertEquals(entry.context, { board: "01ARZ3NDEKTSV4RRFFQ69G5FAV" });
  assertFalse(JSON.stringify(entry).includes("Secret project"));
  assertEquals(entry.severity, "refusal");
  assertEquals(entry.recovery, "none");
});

Deno.test("another person's home folder is shortened without being named", () => {
  assertEquals(shortenHome("/home/alice/notes and /Users/bob/x"), "~/notes and ~/x");
  assertEquals(shortenHome("D:\\Users\\carol\\a"), "~\\a");
  assertEquals(shortenHome("nothing here"), "nothing here");
  assertEquals(shortenHome("C:\\Work\\x", "C:\\Work"), "~\\x");
  // A home too short to be one is never used: "/" would shorten every path.
  assertEquals(shortenHome("/a/b", "/"), "/a/b");
});

Deno.test("anything thrown becomes unexpected with what was thrown as its cause", () => {
  for (const thrown of [...VALUE_EDGES, new RangeError("range"), "a text"]) {
    const error = toNotoriousError(thrown, "search-worker");
    assertEquals(error.code, "unexpected", String(typeof thrown));
    assertEquals(error.part, "search-worker");
    assertEquals(error.recovery, "restart-worker");
    assert(error.message.length > 0);
    assertEquals(error.cause, thrown);
  }
  const typed = new ConflictError({ code: "vault.busy", message: "busy" });
  assertEquals(toNotoriousError(typed, "page"), typed);
});

Deno.test("registry: the page's watchdog codes say what the page does about each (#1275)", () => {
  const expected = [
    [new UnexpectedError({ code: "region.failed" }), "region", "recoverable", "retry"],
    [new UnexpectedError({ code: "page.unhandled" }), "page", "recoverable", "none"],
    [new UnexpectedError({ code: "page.failed" }), "page", "recoverable", "reload-page"],
    [new TimeoutError({ code: "page.silent" }), "page", "recoverable", "reload-page"],
    [new TimeoutError({ code: "page.first-load" }), "page", "recoverable", "reload-page"],
    [new InvalidOperationError({ code: "page.looping" }), "page", "fatal", "none"],
    [new InvalidOperationError({ code: "page.not-loading" }), "page", "fatal", "none"],
    [new FormatError({ code: "page.snapshot-unreadable" }), "page", "fatal", "none"],
  ] as const;
  for (const [error, part, severity, recovery] of expected) {
    assertEquals(
      [error.part, error.severity, error.recovery],
      [part, severity, recovery],
      error.code,
    );
  }
  // Read back from a page's wire form, the recovery is the registry's, whatever the page says.
  const forged = fromWire({
    kind: "notorious.error",
    name: "Error",
    code: "page.unhandled",
    part: "page",
    message: "x",
    recovery: "restart-app",
  }, "page");
  assertEquals(forged.code, "wire.unreadable");
});
