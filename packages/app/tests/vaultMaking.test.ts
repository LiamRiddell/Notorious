/**
 * @module
 * Making a vault never leaves its dialog stuck (parity pass 10): a make that answers is its own
 * answer; one with no answer past the ceiling counts as made when the app's state shows the vault
 * open, and is refused in plain words when it does not; the dialog says it is still getting the
 * vault ready after a few seconds. Hostile: a state read that fails, a path that differs only in
 * case or slashes, and another vault open.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { InvalidOperationError, IOError } from "@notorious/validation/errors";
import { madeWithin, MAKE_STILL_MS, makingStage, showsVault } from "../src/vaultMaking.ts";
import type { AppSnapshot } from "../src/types.ts";

/**
 * The app's state with `path` open.
 */
function stateWith(path: string | null): AppSnapshot {
  return {
    vault: path === null ? null : { id: "01JB8Q00000000000000000VZT", name: "Trip", path },
    entries: [],
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
  };
}

const never = () => new Promise<void>(() => {});

Deno.test("vault making: a make that answers first is its own answer, and so is its failure", async () => {
  const read = () => Promise.reject(new IOError({ message: "not read" }));
  await madeWithin(() => Promise.resolve(), read, () => false, () => {}, 1_000);
  await assertRejects(
    () =>
      madeWithin(
        () => Promise.reject(new IOError({ message: "disk full" })),
        read,
        () => true,
        () => {},
        1_000,
      ),
    IOError,
  );
});

Deno.test("vault making: no answer past the ceiling, the vault open counts as made", async () => {
  const done: AppSnapshot[] = [];
  const state = stateWith("C:\\Vaults\\Trip");
  await madeWithin(
    never,
    () => Promise.resolve(state),
    (read) => showsVault(read, "C:\\Vaults", "Trip"),
    (read) => done.push(read),
    10,
  );
  assertEquals(done, [state]);
});

Deno.test("vault making: no answer and no vault open is refused in plain words", async () => {
  const refused = await assertRejects(
    () => madeWithin(never, () => Promise.resolve(stateWith(null)), () => false, () => {}, 10),
    InvalidOperationError,
  );
  assertEquals(refused.code, "core.vault-slow");
  await assertRejects(
    () =>
      madeWithin(
        never,
        () => Promise.reject(new IOError({ message: "core gone" })),
        () => true,
        () => {},
        10,
      ),
    IOError,
  );
});

Deno.test("vault making: the vault shown is matched by its whole path, slashes and case aside", () => {
  assert(showsVault(stateWith("c:/vaults/trip/"), "C:\\Vaults", " Trip "));
  assert(!showsVault(stateWith("C:\\Vaults\\Trip 2"), "C:\\Vaults", "Trip"));
  assert(!showsVault(stateWith(null), "C:\\Vaults", "Trip"));
});

Deno.test("vault making: the dialog says it is still working after a few seconds", () => {
  assertEquals(makingStage(0), "making");
  assertEquals(makingStage(MAKE_STILL_MS), "still");
  assertEquals(makingStage(Number.NaN), "making");
});
