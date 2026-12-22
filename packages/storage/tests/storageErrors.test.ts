import { assert, assertEquals, assertFalse } from "@std/assert";
import { fromWire } from "@notorious/validation/errorReports";
import {
  ConflictError,
  IOError,
  LimitExceededError,
  NotFoundError,
  toWire,
  UnauthorizedError,
} from "@notorious/validation/errors";
import {
  isStorageError,
  StorageExistsError,
  StorageFailedError,
  StorageMissingError,
  StorageTooLargeError,
  VaultFenceError,
  VaultPathError,
} from "../module.ts";

Deno.test("each storage error extends its standard class with its own code", () => {
  const cases: [Error, abstract new (...parts: never[]) => unknown, string][] = [
    [new StorageMissingError("a.bin"), NotFoundError, "storage.missing"],
    [new StorageExistsError("a.bin"), ConflictError, "storage.exists"],
    [new StorageTooLargeError("a.bin", 9, 8), LimitExceededError, "storage.too-large"],
    [
      new StorageFailedError("full", "There is not enough space on the disk."),
      IOError,
      "storage.failed",
    ],
    [new VaultFenceError("symlink", "a link"), UnauthorizedError, "vault.fenced"],
  ];
  for (const [error, standard, code] of cases) {
    assert(error instanceof standard, code);
    assertEquals(Reflect.get(error, "code"), code);
    assert(isStorageError(error), code);
  }
});

Deno.test("a storage error crosses a thread as its standard class with its problem kept", () => {
  const read = fromWire(toWire(new StorageFailedError("denied", "Access is denied.")));
  assert(read instanceof IOError);
  assertEquals([read.code, read.context["problem"], read.message], [
    "storage.failed",
    "denied",
    "Access is denied.",
  ]);
  const missing = fromWire(toWire(new StorageMissingError("docs/a.bin")));
  assert(missing instanceof NotFoundError);
  assertEquals(missing.code, "storage.missing");
});

Deno.test("isStorageError refuses a path refusal, a fault and look-alikes", () => {
  assertFalse(isStorageError(new VaultPathError("empty", "", "a path cannot be empty")));
  assertFalse(isStorageError(new TypeError("bad")));
  assertFalse(isStorageError(new Deno.errors.NotFound("the disk's own")));
  assertFalse(isStorageError({ name: "StorageMissingError", code: "storage.missing" }));
  assertFalse(isStorageError(null));
});
