/**
 * The vault's errors are NotoriousErrors (#1284, ADR-0321): each domain class extends the closest
 * standard class with a registered code and keeps its name and its `problem`; every other throw
 * is a standard class; and a catch handles only what it expects, logging what it cannot throw.
 */
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  ArgumentError,
  FormatError,
  InvalidOperationError,
  IOError,
  isNotoriousError,
  LimitExceededError,
  NotSupportedError,
  toWire,
  UnauthorizedError,
} from "@notorious/validation/errors";
import { fromWire, routeErrorLog } from "@notorious/validation/errorReports";
import {
  AppStateError,
  BlobError,
  BoardFence,
  BoardJournal,
  canonicalJson,
  DocumentError,
  isVaultPath,
  ThreadJournal,
  VaultCloseError,
  VaultError,
  VaultFenceError,
  VaultFileError,
  VaultPathError,
  VaultWorkerState,
} from "../module.ts";
import { ExportPlaceError } from "../src/exportWriter.ts";
import { ImageRefused, RowFileRefused } from "../src/vaultFiles.ts";
import { isFileSystemError } from "../src/fileFailures.ts";

Deno.test("typed errors: each vault class is its standard class, with its code", () => {
  // Each class, the standard class it extends and the code it raises; then each is checked as
  // made and as read back from the wire.
  const cases = [
    { error: new AppStateError("m"), standard: ArgumentError, code: "state.refused" },
    { error: new BlobError("too_large", "m"), standard: FormatError, code: "vault.blob-refused" },
    {
      error: new DocumentError("bad_id", "m"),
      standard: FormatError,
      code: "vault.document-unreadable",
    },
    {
      error: new ExportPlaceError("m"),
      standard: UnauthorizedError,
      code: "export.place-refused",
    },
    {
      error: new VaultFileError("bad_magic", "m"),
      standard: FormatError,
      code: "vault.file-unusable",
    },
    {
      error: new VaultError("not_a_vault", "m"),
      standard: ArgumentError,
      code: "vault.folder-refused",
    },
    {
      error: new VaultFenceError("symlink", "m"),
      standard: UnauthorizedError,
      code: "vault.fenced",
    },
    {
      error: new VaultPathError("empty", "", "m"),
      standard: ArgumentError,
      code: "vault.path-refused",
    },
    { error: new ImageRefused("m"), standard: ArgumentError, code: "vault.image-refused" },
    { error: new RowFileRefused("m"), standard: ArgumentError, code: "vault.file-refused" },
  ] as const;
  for (const { error, standard, code } of cases) {
    assert(error instanceof standard, error.name);
    assertEquals(error.code, code);
    assertEquals(error.severity, "refusal");
    const read = fromWire(toWire(error));
    assert(read instanceof standard, error.name);
    assertEquals([read.name, read.code], [error.name, code]);
  }
  assertEquals(new VaultFenceError("symlink", "m").context["problem"], "symlink");
  assertEquals(new VaultPathError("too_deep", "a/b", "m").context["problem"], "too_deep");
});

Deno.test("typed errors: a vault that closed with unsaved changes is a recoverable IOError", () => {
  const error = new VaultCloseError(["board one", "board two"]);
  assert(error instanceof IOError);
  assertEquals([error.code, error.severity, error.recovery], [
    "vault.close-unsaved",
    "recoverable",
    "none",
  ]);
  assertEquals(error.context["unsaved"], 2);
  assertEquals(error.failures, ["board one", "board two"]);
  // A thousand failures still make one error, its message cut to the limit.
  const many = new VaultCloseError(Array.from({ length: 1_000 }, (_, at) => `board ${at}`));
  assert(many.message.length <= 2_000);
  assertEquals(many.failures.length, 1_000);
});

Deno.test("typed errors: misuse throws a standard class with its default code", () => {
  assertEquals(
    assertThrows(() => canonicalJson(Number.NaN), ArgumentError).code,
    "argument.invalid",
  );
  for (const value of [() => 1, Symbol("s"), 1n]) {
    assertEquals(
      assertThrows(() => canonicalJson(value), NotSupportedError).code,
      "operation.not-supported",
    );
  }
  for (const name of ["", "..", "../board", "a\\b", ...PROTOTYPE_WORDS]) {
    const board = assertThrows(() => new BoardJournal("journal").pathOf(name), ArgumentError);
    assertEquals(board.context["argument"], "board");
    const thread = assertThrows(() => new ThreadJournal("journal").pathOf(name), ArgumentError);
    assertEquals(thread.context["argument"], "name");
  }
  const closed = assertThrows(() => new VaultWorkerState().vault(), InvalidOperationError);
  assertEquals(closed.code, "operation.invalid");
});

Deno.test("typed errors: an error the disk or the fence raised is told from a fault", () => {
  const disk = [
    new Deno.errors.NotFound("gone"),
    new Deno.errors.PermissionDenied("locked"),
    new Deno.errors.Busy("in use"),
    new VaultFenceError("symlink", "a link"),
  ];
  for (const error of disk) assert(isFileSystemError(error), error.name);
  const faults = [
    new Error("a bug"),
    new TypeError("a bug"),
    new VaultPathError("empty", "", "no name"),
    new LimitExceededError(),
    { name: "NotFound", message: "a look-alike" },
    "NotFound",
    null,
    undefined,
    ...PROTOTYPE_WORDS,
  ];
  for (const error of faults) assertFalse(isFileSystemError(error), String(error));
});

Deno.test("typed errors: a refused path is not a vault path, and nothing else is caught", () => {
  for (const path of ["", "..", "a/../b", "CON", "a‮b", 7, null, ...PROTOTYPE_WORDS]) {
    assertEquals(typeof isVaultPath(path), "boolean");
  }
  assertFalse(isVaultPath("../escape"));
  assert(isVaultPath("docs/board"));
  const refused = assertThrows(() => {
    throw new VaultPathError("bad_segment", "../escape", "a segment is ..");
  }, ArgumentError);
  assert(isNotoriousError(refused, "vault.path-refused"));
});

Deno.test("typed errors: a fence whose port is closed resolves, and why is logged", async () => {
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    const fence = new BoardFence(() => {
      throw new DOMException("the port is closed", "InvalidStateError");
    }, 1_000);
    await fence.ask();
    assertEquals(fence.waiting, 0);
  } finally {
    restore();
  }
  assertEquals(lines.length, 1);
  const logged = lines[0] ?? "";
  assert(logged.includes('"code":"unexpected"'), logged);
  assert(logged.includes('"part":"vault-worker"'), logged);
});

Deno.test("typed errors: unsaved changes larger than a journal holds are a limit", async () => {
  /**
   * Bytes that say they are a gigabyte, so the limit is reached without holding one.
   */
  class Huge extends Uint8Array {
    override get byteLength(): number {
      return 2 ** 30;
    }
  }
  const folder = await Deno.makeTempDir();
  try {
    const journal = new ThreadJournal(folder);
    // A failed write is remembered, never thrown, and nothing is written.
    await journal.write("index", () => new Huge(1));
    assert(journal.problem !== null, "the limit is remembered");
    assertEquals(await journal.read("index"), []);
    // The next write that fits clears it.
    await journal.write("index", () => new Uint8Array([1]));
    assertEquals(journal.problem, null);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
