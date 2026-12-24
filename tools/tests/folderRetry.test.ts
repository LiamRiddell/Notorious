/**
 * Removing or moving a test's folder while something is still letting go of it (#4008,
 * folderRetry.ts): a refusal that passes is tried again within a limit; nothing else is.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { toFileUrl } from "@std/path";
import {
  isTransientRemoval,
  isTransientRename,
  removeWithRetry,
  renameWithRetry,
} from "../folderRetry.ts";

const NOT_EMPTY_LINUX = "Directory not empty (os error 39): remove '/tmp/vault'";

/**
 * A removal that refuses `refusals` times with `refusal`, then removes.
 */
function refusing(refusal: () => Error, refusals: number) {
  const calls = { made: 0 };
  const remove = (): Promise<void> => {
    calls.made += 1;
    return calls.made <= refusals ? Promise.reject(refusal()) : Promise.resolve();
  };
  return { calls, remove };
}

Deno.test("removeWithRetry: a folder that is not empty when removed is removed on a later try (#4008)", async () => {
  for (const text of [NOT_EMPTY_LINUX, "Directory not empty (os error 66): remove 'x'"]) {
    const { calls, remove } = refusing(() => new Error(text), 3);
    await removeWithRetry("a folder", remove, 10, 1);
    assertEquals(calls.made, 4, text);
  }
});

Deno.test("removeWithRetry: a real folder a worker keeps writing into goes once the writing stops", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-remove-retry-" });
  await Deno.mkdir(`${folder}/inner`);
  let writing = true;
  // A writer that adds a file to the folder's inner folder every few milliseconds, as a vault's
  // worker does, until it is told to stop.
  const writer = (async () => {
    for (let count = 0; writing; count++) {
      await Deno.writeTextFile(`${folder}/inner/file${count}`, "x").catch(() => {});
      await new Promise((done) => setTimeout(done, 2));
    }
  })();
  setTimeout(() => (writing = false), 100);
  await removeWithRetry(folder);
  await writer;
  assert(!(await Deno.stat(folder).then(() => true, () => false)), "the folder is gone");
});

Deno.test("removeWithRetry: a folder already gone is removed, and any other failure is thrown at once", async () => {
  const gone = refusing(() => new Deno.errors.NotFound("no such folder"), 5);
  await removeWithRetry("a folder", gone.remove, 10, 1);
  assertEquals(gone.calls.made, 1);
  const other = refusing(() => new Error("Not a directory (os error 20)"), 5);
  await assertRejects(() => removeWithRetry("a folder", other.remove, 10, 1), Error, "os error 20");
  assertEquals(other.calls.made, 1);
});

Deno.test("removeWithRetry: a refusal that never passes is given up on after the tries allowed, and the last is thrown", async () => {
  const stuck = refusing(() => new Error(NOT_EMPTY_LINUX), Number.POSITIVE_INFINITY);
  await assertRejects(() => removeWithRetry("a folder", stuck.remove, 5, 1), Error, "os error 39");
  assertEquals(stuck.calls.made, 5);
  // One try, no tries and a count that is no number still make one try and give its failure.
  for (const attempts of [1, 0, -3, Number.NaN]) {
    const once = refusing(() => new Error(NOT_EMPTY_LINUX), Number.POSITIVE_INFINITY);
    await assertRejects(() => removeWithRetry("a folder", once.remove, attempts, 1));
    assertEquals(once.calls.made, 1, `attempts ${attempts}`);
  }
});

Deno.test("isTransientRemoval: the refusals that pass, and look-alikes that do not", () => {
  assert(isTransientRemoval(new Error(NOT_EMPTY_LINUX)));
  assert(isTransientRemoval(new Error("The process cannot access the file (os error 32)")));
  assert(isTransientRemoval(new Deno.errors.PermissionDenied("held")));
  assert(!isTransientRemoval(new Error("No such file or directory (os error 2)")));
  assert(!isTransientRemoval(new Error("Not a directory (os error 20)")));
  // An error code that only starts like a transient one, and values that are no errors at all.
  assert(!isTransientRemoval(new Error("failed (os error 390)")));
  assert(!isTransientRemoval(undefined));
  assert(!isTransientRemoval("os error 4"));
});

/**
 * A move that refuses `refusals` times with `refusal`, then moves; every call is kept.
 */
function refusingRename(refusal: () => Error, refusals: number) {
  const calls: Array<readonly [string, string]> = [];
  const rename = (from: string, to: string): Promise<void> => {
    calls.push([from, to]);
    return calls.length <= refusals ? Promise.reject(refusal()) : Promise.resolve();
  };
  return { calls, rename };
}

Deno.test("renameWithRetry: a folder a scanner holds for a moment is moved on a later try (#4008)", async () => {
  const refusals = [
    () => new Deno.errors.PermissionDenied("Access is denied. (os error 5)"),
    () => new Deno.errors.Busy("busy"),
    () => new Error("The process cannot access the file (os error 32)"),
    () => new Error("The process cannot access the file (os error 33)"),
    () => new Error("Device or resource busy (os error 16)"),
  ];
  for (const refusal of refusals) {
    const { calls, rename } = refusingRename(refusal, 3);
    await renameWithRetry("from", "to", rename, 10, 1);
    assertEquals(calls.length, 4, refusal().message);
    assert(calls.every(([from, to]) => from === "from" && to === "to"));
  }
});

Deno.test("renameWithRetry: a folder that is not there, or any other failure, is thrown at once", async () => {
  const missing = refusingRename(() => new Deno.errors.NotFound("no such folder"), 5);
  await assertRejects(
    () => renameWithRetry("from", "to", missing.rename, 10, 1),
    Deno.errors.NotFound,
  );
  assertEquals(missing.calls.length, 1);
  for (
    const text of [
      "Directory not empty (os error 39)",
      "Not a directory (os error 20)",
      "Cross-device link (os error 18)",
    ]
  ) {
    const other = refusingRename(() => new Error(text), 5);
    await assertRejects(() => renameWithRetry("from", "to", other.rename, 10, 1), Error, text);
    assertEquals(other.calls.length, 1, text);
  }
});

Deno.test("renameWithRetry: a hold that never lets go is given up on after the tries allowed, and the last is thrown", async () => {
  const held = refusingRename(
    () => new Deno.errors.PermissionDenied("Access is denied. (os error 5)"),
    Number.POSITIVE_INFINITY,
  );
  await assertRejects(
    () => renameWithRetry("from", "to", held.rename, 5, 1),
    Deno.errors.PermissionDenied,
  );
  assertEquals(held.calls.length, 5);
  // One try, no tries and a count that is no number still make one try and give its failure.
  for (const attempts of [1, 0, -3, Number.NaN]) {
    const once = refusingRename(
      () => new Deno.errors.PermissionDenied("held"),
      Number.POSITIVE_INFINITY,
    );
    await assertRejects(() => renameWithRetry("from", "to", once.rename, attempts, 1));
    assertEquals(once.calls.length, 1, `attempts ${attempts}`);
  }
});

Deno.test("renameWithRetry: a real folder is moved, and moved back, with its files", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-rename-retry-" });
  try {
    await Deno.mkdir(`${root}/vault`);
    await Deno.writeTextFile(`${root}/vault/file.txt`, "kept");
    await renameWithRetry(`${root}/vault`, `${root}/moved`);
    assertEquals(await Deno.readTextFile(`${root}/moved/file.txt`), "kept");
    await assertRejects(() => Deno.stat(`${root}/vault`), Deno.errors.NotFound);
    await renameWithRetry(`${root}/moved`, `${root}/vault`);
    assertEquals(await Deno.readTextFile(`${root}/vault/file.txt`), "kept");
    // A folder that is not there is the caller's mistake, and says so at once.
    await assertRejects(
      () => renameWithRetry(`${root}/nothing`, `${root}/else`),
      Deno.errors.NotFound,
    );
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("isTransientRename: holds that pass, and look-alikes and other failures that do not", () => {
  assert(isTransientRename(new Deno.errors.PermissionDenied("held")));
  assert(isTransientRename(new Deno.errors.Busy("busy")));
  assert(isTransientRename(new Error("Access is denied. (os error 5): rename 'a' -> 'b'")));
  assert(isTransientRename(new Error("sharing violation (os error 32)")));
  assert(!isTransientRename(new Deno.errors.NotFound("gone")));
  assert(!isTransientRename(new Deno.errors.AlreadyExists("taken")));
  // A code that only starts like a transient one, and values that are no errors at all.
  assert(!isTransientRename(new Error("failed (os error 50)")));
  assert(!isTransientRename(new Error("failed (os error 320)")));
  assert(!isTransientRename(new Error("Directory not empty (os error 39)")));
  assert(!isTransientRename(undefined));
  assert(!isTransientRename(null));
  assert(!isTransientRename("os error 7"));
});

Deno.test("removeWithRetry: a folder held for a moment on Windows is removed on a later try", async () => {
  const refusals = [
    () => new Deno.errors.PermissionDenied("Access is denied. (os error 5)"),
    () => new Deno.errors.Busy("busy"),
    () => new Error("The process cannot access the file (os error 32)"),
    () => new Error("The directory is not empty. (os error 145)"),
  ];
  for (const refusal of refusals) {
    const { calls, remove } = refusing(refusal, 2);
    await removeWithRetry("a folder", remove, 10, 1);
    assertEquals(calls.made, 3, refusal().message);
  }
});

Deno.test("the test kit gives tests the same removal and move", async () => {
  const kit = await import("#test-kit");
  assertEquals(kit.removeWithRetry, removeWithRetry);
  assertEquals(kit.renameWithRetry, renameWithRetry);
});

Deno.test("removeWithRetry: a folder given as a URL is removed too", async () => {
  const folder = await Deno.makeTempDir({ prefix: "folder-retry-url-" });
  await Deno.writeTextFile(`${folder}/file.txt`, "x");
  await removeWithRetry(toFileUrl(`${folder}/`));
  await assertRejects(() => Deno.stat(folder), Deno.errors.NotFound);
});
