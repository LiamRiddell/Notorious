/**
 * Reading a vault's plugin floors as a board opens or a content view loads (ADR-0408 §2): a vault
 * worker restarted while it is asked is waited for, and the fresh one is asked, so a board that
 * opens across a restart still opens, as the load before it already did. Any other failure, and
 * a worker that goes on restarting, is thrown as before. The restart is a deferred promise that the
 * test settles only after the first question has failed, so a read that did not wait for it would
 * ask the worker it had, not the one that replaced it.
 */
import "#every-plugin-model";
import { assertEquals, assertRejects } from "@std/assert";
import { IOError } from "@notorious/validation/errors";
import type { VaultRecord } from "@notorious/vault";
import { AttachedVault, FLOOR_ATTEMPTS, HEALTHY } from "../src/attachedVault.ts";
import { vaultFloorOf } from "../src/contentPointers.ts";
import { VaultFloors } from "../src/vaultFloors.ts";
import type { VaultThread } from "../src/vaultThread.ts";
import { VaultRestarted } from "../src/vaultRefusals.ts";

const RECORD: VaultRecord = {
  id: "01JB8Q00000000000000000VLT",
  name: "Trip",
  path: ".",
  lastOpened: "2026-10-25T00:00:00.000Z",
};

/**
 * A worker whose floors are asked by `ask`, which counts the asks.
 */
function worker(ask: (asked: number) => Promise<VaultFloors>) {
  const state = { asked: 0 };
  const thread: VaultThread = Object.assign(Object.create(null), {
    floors: () => ask(++state.asked),
    health: () => Promise.resolve(HEALTHY),
  });
  return { thread, state };
}

/**
 * A restart under way that the test ends by hand.
 */
function deferred() {
  let end: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    end = resolve;
  });
  return { done, end };
}

/**
 * Lets every promise that can settle settle, so a read that did not wait has gone on by now.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("vault floors: a worker restarted under the question is waited for, and the fresh one is asked", async () => {
  const old = worker(() => Promise.reject(new VaultRestarted()));
  const fresh = worker(() => Promise.resolve(new VaultFloors([])));
  const vault = new AttachedVault(RECORD, old.thread, () => {});
  const restart = deferred();
  vault.restart = restart.done;
  const reading = vault.readFloors(old.thread);
  // The first question has failed and the restart has not ended: nothing is asked again meanwhile,
  // never the old worker a second time and not yet the fresh one.
  await settle();
  assertEquals(old.state.asked, 1);
  assertEquals(fresh.state.asked, 0);
  // The restart ends with the fresh worker in place, and the answer comes from it.
  vault.thread = fresh.thread;
  restart.end();
  assertEquals([...await reading], []);
  assertEquals(old.state.asked, 1);
  assertEquals(fresh.state.asked, 1);
});

Deno.test("vault floors: the third try answers, and a worker that never answers is refused by name after the third", async () => {
  // Three tries in all: two restarts, each waited for, then the answer.
  const first = worker(() => Promise.reject(new VaultRestarted()));
  const second = worker(() => Promise.reject(new VaultRestarted()));
  const third = worker(() => Promise.resolve(new VaultFloors([])));
  const vault = new AttachedVault(RECORD, first.thread, () => {});
  const restarts = [deferred(), deferred()];
  const successors = [second.thread, third.thread];
  vault.restart = restarts[0]?.done ?? null;
  const reading = vault.readFloors(first.thread);
  for (const [at, restart] of restarts.entries()) {
    await settle();
    vault.restart = restarts[at + 1]?.done ?? null;
    vault.thread = successors[at] ?? vault.thread;
    restart.end();
  }
  assertEquals([...await reading], []);
  assertEquals([first.state.asked, second.state.asked, third.state.asked], [1, 1, 1]);
  // A worker that fails the third time too is not asked a fourth: the refusal names the restart.
  const never = worker(() => Promise.reject(new VaultRestarted()));
  const stuck = new AttachedVault(RECORD, never.thread, () => {});
  await assertRejects(() => stuck.readFloors(), VaultRestarted);
  assertEquals(never.state.asked, FLOOR_ATTEMPTS);
});

Deno.test("vault floors: any other failure is thrown at once, and is not asked again", async () => {
  const broken = worker(() => Promise.reject(new IOError({ message: "no worker" })));
  const vault = new AttachedVault(RECORD, broken.thread, () => {});
  await assertRejects(() => vault.readFloors(), IOError);
  assertEquals(broken.state.asked, 1);
  const thrown = worker(() => {
    throw new TypeError("a fault in the worker's answer");
  });
  const other = new AttachedVault(RECORD, thrown.thread, () => {});
  await assertRejects(() => other.readFloors(), TypeError);
  assertEquals(thrown.state.asked, 1);
});

Deno.test("vault floors: a worker that answers the first time is asked once", async () => {
  const ready = worker(() => Promise.resolve(new VaultFloors([])));
  const vault = new AttachedVault(RECORD, ready.thread, () => {});
  assertEquals([...await vault.readFloors()], []);
  assertEquals(ready.state.asked, 1);
});

Deno.test("vault floors: a content view's floor is read the same way, so a restart under it is waited for", async () => {
  const old = worker(() => Promise.reject(new VaultRestarted()));
  const fresh = worker(() =>
    Promise.resolve(new VaultFloors([{ plugin: "tables", version: 3, window: true }]))
  );
  const vault = new AttachedVault(RECORD, old.thread, () => {});
  const restart = deferred();
  vault.restart = restart.done;
  const reading = vaultFloorOf(vault, "tables");
  await settle();
  assertEquals(fresh.state.asked, 0, "the fresh worker is not asked before the restart ends");
  vault.thread = fresh.thread;
  restart.end();
  assertEquals(await reading, { floor: 3, window: true });
  assertEquals(old.state.asked, 1);
  // A vault whose worker keeps restarting is refused by name, never read as no floor.
  const never = worker(() => Promise.reject(new VaultRestarted()));
  await assertRejects(
    () => vaultFloorOf(new AttachedVault(RECORD, never.thread, () => {}), "tables"),
    VaultRestarted,
  );
});
