import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import {
  StorageExistsError,
  StorageFailedError,
  StorageMissingError,
  VaultFenceError,
} from "@notorious/storage";
import { isDiskError, storageFailure } from "../module.ts";

Deno.test("storageFailure names a file not there, one already there, and a folder used as a file", () => {
  const missing = storageFailure(new Deno.errors.NotFound("gone"), "docs/a.bin");
  assert(missing instanceof StorageMissingError);
  assertEquals(missing.path, "docs/a.bin");
  assert(
    storageFailure(new Deno.errors.NotADirectory("not a dir"), "a/b") instanceof
      StorageMissingError,
  );
  const taken = storageFailure(new Deno.errors.AlreadyExists("taken"), "a.bin");
  assert(taken instanceof StorageExistsError);
  assert(
    taken.cause instanceof Deno.errors.AlreadyExists,
    "the disk's own error is kept as the cause",
  );
});

Deno.test("storageFailure keeps a full disk and a refused folder in the system's own words", () => {
  for (
    const message of [
      "There is not enough space on the disk. (os error 112)",
      "No space left on device (os error 28)",
    ]
  ) {
    const full = storageFailure(new Error(message), "a.bin");
    assert(full instanceof StorageFailedError);
    assertEquals([full.problem, full.message], ["full", message]);
  }
  const denied = storageFailure(
    new Deno.errors.PermissionDenied("Access is denied. (os error 5)"),
    "a",
  );
  assert(denied instanceof StorageFailedError);
  assertEquals(denied.problem, "denied");
  const ungranted = storageFailure(new Deno.errors.NotCapable("no grant"), "a");
  assert(ungranted instanceof StorageFailedError);
  assertEquals(ungranted.problem, "denied");
  const busy = storageFailure(new Deno.errors.Busy("in use"), "a");
  assert(busy instanceof StorageFailedError);
  assertEquals(busy.problem, "failed");
});

Deno.test("storageFailure passes a fence refusal and a fault in the code through unchanged", () => {
  const fenced = new VaultFenceError("symlink", "a link");
  assertStrictEquals(storageFailure(fenced, "a"), fenced);
  const refused = new ArgumentError({ message: "no" });
  assertStrictEquals(storageFailure(refused, "a"), refused);
  const fault = new TypeError("undefined is not a function");
  assertStrictEquals(storageFailure(fault, "a"), fault, "a TypeError is a bug, never the disk");
  assertStrictEquals(storageFailure("thrown text", "a"), "thrown text");
  assertStrictEquals(storageFailure(null, "a"), null);
});

Deno.test("isDiskError takes Deno's errors and a plain Error, never another built-in class", () => {
  assert(isDiskError(new Deno.errors.NotFound("gone")));
  assert(isDiskError(new Error("The device is not ready. (os error 21)")));
  assert(!isDiskError(new TypeError("bad")));
  assert(!isDiskError(new RangeError("bad")));
  assert(!isDiskError({ message: "looks like an error", name: "Error" }), "a look-alike object");
  assert(!isDiskError(undefined));
});
