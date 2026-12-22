/**
 * The model's errors are NotoriousErrors (#1284, ADR-0321): each domain class extends the closest
 * standard class with a registered code, keeps its name and its `problem`, carries the problem in
 * its context, crosses a thread as its standard class, and every other throw is a standard class.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  ArgumentError,
  DisposedError,
  FormatError,
  isNotoriousError,
  NotoriousError,
  NotSupportedError,
  toWire,
} from "@notorious/validation/errors";
import {
  Board,
  BoardError,
  BoardHistoryReader,
  cleanName,
  CrdtDocument,
  CrdtError,
  GoldenError,
  readGoldenFixture,
  SchemaError,
  StepError,
  ThreadIndexError,
  ThreadMessages,
  ThreadMessagesError,
  TreeError,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { fromWire } from "@notorious/validation/errorReports";

Deno.test("typed errors: each domain class is its standard class, with its code and problem", () => {
  const cases = [
    {
      error: new BoardError("bad_block", "m"),
      standard: ArgumentError,
      code: "board.edit-refused",
    },
    { error: new CrdtError("corrupt", "m"), standard: FormatError, code: "crdt.unreadable" },
    {
      error: new SchemaError("newer_schema", "m"),
      standard: NotSupportedError,
      code: "board.schema-unsupported",
    },
    {
      error: new ThreadIndexError("bad_record", "m"),
      standard: ArgumentError,
      code: "thread.index-refused",
    },
    {
      error: new ThreadMessagesError("full", "m"),
      standard: ArgumentError,
      code: "thread.messages-refused",
    },
    { error: new TreeError("bad_name", "m"), standard: ArgumentError, code: "tree.refused" },
  ] as const;
  for (const { error, standard, code } of cases) {
    assert(error instanceof standard, error.name);
    assert(error instanceof NotoriousError, error.name);
    assertEquals(error.code, code);
    assertEquals(error.severity, "refusal");
    assertEquals(error.recovery, "none");
    assertEquals(error.context["problem"], error.problem);
    assertEquals(error.message, "m");
    // Across a thread it comes back as its standard class, with its own name and code.
    const read = fromWire(toWire(error));
    assert(read instanceof standard, error.name);
    assertEquals([read.name, read.code], [error.name, code]);
  }
  for (const error of [new StepError("m"), new GoldenError("m")]) {
    assert(error instanceof FormatError, error.name);
  }
  assertEquals(new StepError("m").code, "migration.step-failed");
  assertEquals(new GoldenError("m").code, "migration.fixture-malformed");
});

Deno.test("typed errors: the cause a domain error was raised for is kept", () => {
  const cause = new SyntaxError("not JSON");
  assertEquals(new CrdtError("corrupt", "m", { cause }).cause, cause);
  assertEquals(new GoldenError("m", { cause }).cause, cause);
  // Bytes Loro cannot read keep what Loro threw as the cause.
  const thrown = assertThrows(() => CrdtDocument.meta(new Uint8Array([1, 2, 3])), CrdtError);
  assertEquals(thrown.problem, "corrupt");
  assert(thrown.cause !== undefined, "the cause is kept");
});

Deno.test("typed errors: a real refusal is caught by its class and by its code", () => {
  const error = assertThrows(() => cleanName(7), TreeError);
  assert(isNotoriousError(error, "tree.refused"));
  for (const word of PROTOTYPE_WORDS) {
    const board = Board.create();
    assert(
      isNotoriousError(assertThrows(() => board.convertBlock(word, "note")), "board.edit-refused"),
    );
  }
  const messages = assertThrows(() => ThreadMessages.open("not a thread"), ThreadMessagesError);
  assertEquals(messages.problem, "other_thread");
});

Deno.test("typed errors: misuse throws a standard class with its default code", () => {
  const document = CrdtDocument.create();
  // A mark no document made, as a caller could forge one.
  const forged = Object.freeze({ mark: true as const });
  const mark = assertThrows(() => document.revertTo(forged), ArgumentError);
  assertEquals([mark.code, mark.context["argument"]], ["argument.invalid", "mark"]);
  const reader = BoardHistoryReader.open(Board.create().document.exportSnapshot());
  reader.free();
  for (const use of [() => reader.read(1), () => reader.rootChange()]) {
    assertEquals(assertThrows(use, DisposedError).code, "operation.disposed");
  }
  assert(loroOf(document) !== undefined);
});

Deno.test("typed errors: damaged bytes still read as none, never as a thrown error", () => {
  const document = CrdtDocument.create();
  const damaged = [new Uint8Array([1, 2, 3]), new Uint8Array(64).fill(255)];
  for (const bytes of damaged) {
    assertEquals(CrdtDocument.versionOf(bytes), null);
    assertEquals(CrdtDocument.isThinned(bytes), false);
    assertEquals(document.dependenciesOf(bytes), null);
  }
  const refused = assertThrows(() => document.import(new Uint8Array([1, 2, 3])), CrdtError);
  assertEquals(refused.code, "crdt.unreadable");
});

Deno.test("typed errors: a golden fixture that is not JSON keeps why as its cause", () => {
  for (const text of ["", "{", "\u0000", "[]"]) {
    const error = assertThrows(() => readGoldenFixture(text), GoldenError);
    assertEquals(error.code, "migration.fixture-malformed");
  }
  assert(assertThrows(() => readGoldenFixture("{"), GoldenError).cause instanceof SyntaxError);
  assertEquals(new StepError("a step wrote a number that is not finite").severity, "refusal");
});
