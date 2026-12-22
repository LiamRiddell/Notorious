/**
 * The codes of the model's, the vault's and the protocol's domain errors (#1284): each is
 * registered to the standard class its domain class extends, so `fromWire` rebuilds it as that
 * class, and none can be raised as a class it is not registered to.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  ArgumentError,
  type ErrorCode,
  errorDefinition,
  FormatError,
  isCodeOf,
  standardClassOf,
  type StandardErrorName,
  toWire,
  UnauthorizedError,
} from "../errors.ts";
import { fromWire } from "../errorReports.ts";

/**
 * Each domain code with the standard class it is registered to.
 */
const DOMAIN_CODES: ReadonlyArray<readonly [ErrorCode, StandardErrorName]> = [
  ["board.edit-refused", "ArgumentError"],
  ["crdt.unreadable", "FormatError"],
  ["board.schema-unsupported", "NotSupportedError"],
  ["migration.step-failed", "FormatError"],
  ["migration.plugin-left", "FormatError"],
  ["migration.fixture-malformed", "FormatError"],
  ["tree.refused", "ArgumentError"],
  ["thread.index-refused", "ArgumentError"],
  ["thread.messages-refused", "ArgumentError"],
  ["state.refused", "ArgumentError"],
  ["vault.blob-refused", "FormatError"],
  ["vault.document-unreadable", "FormatError"],
  ["export.place-refused", "UnauthorizedError"],
  ["vault.file-unusable", "FormatError"],
  ["vault.folder-refused", "ArgumentError"],
  ["vault.fenced", "UnauthorizedError"],
  ["vault.path-refused", "ArgumentError"],
  ["vault.image-refused", "ArgumentError"],
  ["vault.file-refused", "ArgumentError"],
  ["asset.registry-refused", "ArgumentError"],
  ["asset.label-unreadable", "FormatError"],
  ["vault.close-unsaved", "IOError"],
  ["request.id-reused", "ArgumentError"],
  ["storage.missing", "NotFoundError"],
  ["storage.exists", "ConflictError"],
  ["storage.too-large", "LimitExceededError"],
  ["storage.failed", "IOError"],
  ["storage.endpoint-refused", "ArgumentError"],
  ["storage.overwrites", "NotSupportedError"],
  ["sync.key-refused", "UnauthorizedError"],
  ["sync.file-refused", "FormatError"],
  ["sync.vault-refused", "ConflictError"],
  ["vault.key-refused", "UnauthorizedError"],
  ["vault.sealed-refused", "FormatError"],
  ["vault.encryption-refused", "InvalidOperationError"],
];

Deno.test("domain codes: each is registered to its standard class", () => {
  for (const [code, name] of DOMAIN_CODES) {
    assertEquals(standardClassOf(code), name, code);
    assert(isCodeOf(code, name), code);
    // Every one is an honest refusal except a close that could not save and storage that failed,
    // which are recovered: the vault keeps the change and saves it again.
    const recovered = code === "vault.close-unsaved" || code === "storage.failed";
    const expected = recovered ? "recoverable" : "refusal";
    assertEquals(errorDefinition(code).severity, expected, code);
  }
});

Deno.test("domain codes: an error read from the wire is rebuilt as its code's class", () => {
  const fenced = fromWire(
    toWire(new UnauthorizedError({ code: "vault.fenced", context: { problem: "symlink" } })),
  );
  assert(fenced instanceof UnauthorizedError);
  assertEquals(fenced.context["problem"], "symlink");
  const crdt = fromWire(toWire(new FormatError({ code: "crdt.unreadable" })));
  assert(crdt instanceof FormatError);
  // A sender cannot make a refusal into another class by naming it.
  const wire = { ...toWire(new ArgumentError({ code: "tree.refused" })), name: "IOError" };
  const read = fromWire(wire);
  assert(read instanceof ArgumentError);
  assertEquals([read.name, read.code], ["IOError", "tree.refused"]);
});

Deno.test("domain codes: a code is never taken by a class it is not registered to", () => {
  // Only JavaScript could pass these; each falls back to the class's own default code.
  const wrong: unknown = "vault.fenced";
  const made = Reflect.construct(ArgumentError, [{ code: wrong }]);
  assert(made instanceof ArgumentError);
  assertEquals(made.code, "argument.invalid");
  for (const word of PROTOTYPE_WORDS) {
    assertFalse(isCodeOf(word, "ArgumentError"), word);
  }
});
