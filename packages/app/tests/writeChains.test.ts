/**
 * @module
 * The chains of writes a gesture sends one after another (#1326, ../src/writeChains.ts).
 * Ordinary: a chain is kept until it settles and answered unchanged. Boundary: with no chain under
 * way `settled` answers at once, and a chain begun after it is asked is not waited for. Hostile: a
 * chain that is refused or throws is waited for and let go like any other, and its caller still
 * hears the failure; a thousand chains at once are all waited for.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { WriteChains } from "../src/writeChains.ts";

/**
 * Whether `promise` has settled after the jobs queued now have run.
 */
async function hasSettled(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void Promise.allSettled([promise]).then(() => {
    settled = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return settled;
}

Deno.test("write chains: a chain is kept until it settles and answered unchanged", async () => {
  const chains = new WriteChains();
  const chain = Promise.withResolvers<number>();
  const tracked = chains.track(chain.promise);
  assertEquals(chains.size, 1);
  const settled = chains.settled();
  assertEquals(await hasSettled(settled), false, "the wait lasts while the chain is under way");
  chain.resolve(7);
  assertEquals(await tracked, 7);
  await settled;
  assertEquals(chains.size, 0, "a settled chain is let go");
});

Deno.test("write chains: with nothing under way the wait answers at once", async () => {
  const chains = new WriteChains();
  assertEquals(await hasSettled(chains.settled()), true);
  assertEquals(chains.size, 0);
});

Deno.test("write chains: a chain begun after the wait was asked for is not waited for", async () => {
  const chains = new WriteChains();
  const first = Promise.withResolvers<void>();
  chains.track(first.promise);
  const settled = chains.settled();
  const later = Promise.withResolvers<void>();
  chains.track(later.promise);
  first.resolve();
  assertEquals(await hasSettled(settled), true, "only the chain under way when asked counts");
  assertEquals(chains.size, 1);
  later.resolve();
});

Deno.test("write chains: hostile: a chain that fails is waited for, and its caller hears why", async () => {
  const chains = new WriteChains();
  const chain = Promise.withResolvers<void>();
  const tracked = chains.track(chain.promise);
  const settled = chains.settled();
  chain.reject(new Error("The core stopped"));
  await assertRejects(() => tracked, Error, "The core stopped");
  await settled;
  assertEquals(chains.size, 0);
});

Deno.test("write chains: hostile: a thousand chains at once are all waited for", async () => {
  const chains = new WriteChains();
  const all = Array.from({ length: 1_000 }, () => Promise.withResolvers<void>());
  for (const each of all) chains.track(each.promise);
  const settled = chains.settled();
  for (const each of all.slice(0, 999)) each.resolve();
  assertEquals(await hasSettled(settled), false, "one still under way holds the wait");
  all[999]?.resolve();
  await settled;
  assert(chains.size === 0);
});

Deno.test("write chains: the same chain tracked twice is kept once", async () => {
  const chains = new WriteChains();
  const chain = Promise.withResolvers<void>();
  chains.track(chain.promise);
  chains.track(chain.promise);
  assertEquals(chains.size, 1);
  chain.resolve();
  await chains.settled();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(chains.size, 0);
});
