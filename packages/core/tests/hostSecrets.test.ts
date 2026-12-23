/**
 * The credential store as the core reaches it (#3977, hostSecrets.ts): a store that does not
 * answer in time is waited for once, then left alone for `SECRET_SILENT_HOLD_MS`, so a vault's key
 * and its device seed, read one after the other on a Linux desktop with no Secret Service, cost
 * one timeout and not two, and the next open costs none. A refusal, an answer, a clock that went
 * back, a bad name and a port with no grant behave as before. The stand-in host never answers on
 * its own: it answers after the time the request asked for, as the core's own timer does.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  InvalidOperationError,
  IOError,
  isNotoriousError,
  TimeoutError,
} from "@notorious/validation/errors";
import type { WorkerMessage } from "../src/coreMessages.ts";
import { HostSecrets } from "../src/hostSecrets.ts";
import { SECRET_SILENT_HOLD_MS, SECRETS_FAILED } from "../src/secretPort.ts";
import { StorageSecrets } from "../src/storageSecrets.ts";

const VAULT = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const TARGET = `Notorious/vault/${VAULT}`;

/**
 * A host that records every request and answers with `answer`, which may be slow or refuse.
 */
class StandInHost {
  readonly asked: WorkerMessage[] = [];
  readonly ask = (message: WorkerMessage, _id: number, timeoutMs: number): Promise<unknown> => {
    this.asked.push(message);
    return this.answer(message, timeoutMs);
  };
  answer: (message: WorkerMessage, timeoutMs: number) => Promise<unknown>;

  constructor(answer: (message: WorkerMessage, timeoutMs: number) => Promise<unknown>) {
    this.answer = answer;
  }
}

/**
 * What the core's own timer does for a host that never answers: after `timeoutMs` the request
 * fails as silent.
 */
function silentAfter(_message: WorkerMessage, timeoutMs: number): Promise<never> {
  return new Promise((_, reject) =>
    setTimeout(
      () => reject(new TimeoutError({ code: "window.silent", message: "no answer in time" })),
      timeoutMs,
    )
  );
}

/**
 * A hand-driven clock.
 */
function clockAt(start: number): { now: () => number; set: (value: number) => void } {
  let value = start;
  return { now: () => value, set: (next) => void (value = next) };
}

let nextId = 1;
const newId = () => nextId++;

Deno.test("host secrets: a store that never answers is waited for once, and the second read returns at once (#3977)", async () => {
  const host = new StandInHost(silentAfter);
  const secrets = new HostSecrets(true, host.ask, newId);
  const started = performance.now();
  const first = await assertRejects(() => secrets.get(TARGET, 60), IOError);
  const firstTook = performance.now() - started;
  assertEquals(first.message, SECRETS_FAILED);
  assert(firstTook >= 55, `the first read waits its timeout, took ${firstTook}`);
  const second = performance.now();
  const refused = await assertRejects(() => secrets.get(TARGET, 60), IOError);
  assert(performance.now() - second < 30, "the second read is refused at once");
  // The same failure, in the same words and facts, so no caller can tell the two apart.
  assertEquals(refused.message, first.message);
  assertEquals(refused.code, first.code);
  assertEquals(refused.context, first.context);
  assertEquals(host.asked.length, 1);
});

Deno.test("host secrets: the vault key and the device seed on a start cost one timeout, and so does every request kind", async () => {
  const host = new StandInHost(silentAfter);
  const secrets = new HostSecrets(true, host.ask, newId);
  const storage = new StorageSecrets({
    available: true,
    put: (target, secret) => secrets.put(target, secret, 60),
    get: (target) => secrets.get(target, 60),
    remove: (target) => secrets.remove(target, 60),
  });
  const started = performance.now();
  await assertRejects(() => storage.vaultKey(VAULT), IOError);
  await assertRejects(() => storage.deviceSeed(VAULT), IOError);
  await assertRejects(() => storage.removeSyncKey(VAULT), IOError);
  const took = performance.now() - started;
  assert(took >= 55 && took < 55 + 150, `one timeout in all, took ${took}`);
  assertEquals(host.asked.map((message) => message.type), ["secret.get"]);
});

Deno.test("host secrets: after the hold the store is asked again, and an answer ends the silence", async () => {
  const clock = clockAt(1_000);
  const host = new StandInHost(silentAfter);
  const secrets = new HostSecrets(true, host.ask, newId, clock.now);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  clock.set(1_000 + SECRET_SILENT_HOLD_MS - 1);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  assertEquals(host.asked.length, 1, "still held one millisecond before the end");
  clock.set(1_000 + SECRET_SILENT_HOLD_MS);
  host.answer = () => Promise.resolve("kept");
  assertEquals(await secrets.get(TARGET, 5), "kept");
  assertEquals(host.asked.length, 2);
  // The answer ended it: a request now goes to the store, and a later silence starts a new hold.
  assertEquals(await secrets.get(TARGET, 5), "kept");
  assertEquals(host.asked.length, 3);
  host.answer = silentAfter;
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  assertEquals(host.asked.length, 4);
});

Deno.test("host secrets: a put always asks the store, in the hold or not, and an answered one ends the silence (#3977)", async () => {
  const clock = clockAt(1_000);
  const host = new StandInHost(silentAfter);
  const secrets = new HostSecrets(true, host.ask, newId, clock.now);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  // Held: a read is refused at once, but a person saving a key is asked for, and the keyring,
  // unlocked meanwhile, answers.
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  assertEquals(host.asked.length, 1);
  host.answer = () => Promise.resolve(null);
  await secrets.put(TARGET, "kept", 5);
  assertEquals(host.asked.map((message) => message.type), ["secret.get", "secret.put"]);
  // The answered put ended the silence: the next read is asked, not held.
  host.answer = () => Promise.resolve("kept");
  assertEquals(await secrets.get(TARGET, 5), "kept");
  assertEquals(host.asked.length, 3);
});

Deno.test("host secrets: a put that goes unanswered starts the hold for the reads, never for itself", async () => {
  const clock = clockAt(1_000);
  const host = new StandInHost(silentAfter);
  const secrets = new HostSecrets(true, host.ask, newId, clock.now);
  await assertRejects(() => secrets.put(TARGET, "x", 5), IOError);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  assertEquals(host.asked.length, 1, "the read was held");
  await assertRejects(() => secrets.put(TARGET, "y", 5), IOError);
  assertEquals(host.asked.length, 2, "the second put asked again");
});

Deno.test("host secrets: a refused put ends the silence, as any answer does", async () => {
  const host = new StandInHost(silentAfter);
  const secrets = new HostSecrets(true, host.ask, newId);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  host.answer = () =>
    Promise.reject(new InvalidOperationError({ code: "window.refused", message: "locked" }));
  await assertRejects(() => secrets.put(TARGET, "x", 5), IOError);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  assertEquals(host.asked.map((message) => message.type), [
    "secret.get",
    "secret.put",
    "secret.get",
  ]);
});

Deno.test("host secrets: the hold is thirty seconds, and a second vault opened after it asks the store again", async () => {
  assertEquals(SECRET_SILENT_HOLD_MS, 30_000);
  const clock = clockAt(1_000);
  const host = new StandInHost(silentAfter);
  const secrets = new HostSecrets(true, host.ask, newId, clock.now);
  const storage = new StorageSecrets({
    available: true,
    put: (target, secret) => secrets.put(target, secret, 5),
    get: (target) => secrets.get(target, 5),
    remove: (target) => secrets.remove(target, 5),
  });
  // The first vault's key and device seed, read one after the other: one timeout.
  await assertRejects(() => storage.vaultKey(VAULT), IOError);
  await assertRejects(() => storage.deviceSeed(VAULT), IOError);
  assertEquals(host.asked.length, 1);
  // A second vault opened inside the hold is held too; one opened after it asks again.
  const other = "01ARZ3NDEKTSV4RRFFQ69G5FAW";
  clock.set(1_000 + SECRET_SILENT_HOLD_MS - 1);
  await assertRejects(() => storage.vaultKey(other), IOError);
  assertEquals(host.asked.length, 1);
  clock.set(1_000 + SECRET_SILENT_HOLD_MS);
  await assertRejects(() => storage.vaultKey(other), IOError);
  await assertRejects(() => storage.deviceSeed(other), IOError);
  assertEquals(host.asked.length, 2);
});

Deno.test("host secrets: a refusal is not a silence, and the next request is still asked", async () => {
  const host = new StandInHost(() =>
    Promise.reject(new InvalidOperationError({ code: "window.refused", message: "no keyring" }))
  );
  const secrets = new HostSecrets(true, host.ask, newId);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  assertEquals(host.asked.length, 2);
});

Deno.test("host secrets: a clock that went back never ends a silence early or lasts for ever", async () => {
  const clock = clockAt(50_000);
  const host = new StandInHost(silentAfter);
  const secrets = new HostSecrets(true, host.ask, newId, clock.now);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  clock.set(10);
  // Before the silence began, the store is asked again rather than held for the age of the clock.
  host.answer = () => Promise.resolve(null);
  assertEquals(await secrets.get(TARGET, 5), null);
  assertEquals(host.asked.length, 2);
});

Deno.test("host secrets: bad names and a port with no grant are refused as before, silence or not", async () => {
  const host = new StandInHost(silentAfter);
  const secrets = new HostSecrets(true, host.ask, newId);
  await assertRejects(() => secrets.get(TARGET, 5), IOError);
  // A name that is not Notorious's is still an argument error, not the store's silence.
  const bad = await assertRejects(() => secrets.get("../etc/passwd", 5));
  assert(isNotoriousError(bad) && bad.name === "ArgumentError", String(bad));
  const none = new HostSecrets(false, host.ask, newId);
  const refused = await assertRejects(() => none.get(TARGET));
  assert(isNotoriousError(refused) && refused.name === "NotSupportedError");
  assertEquals(host.asked.length, 1);
});

Deno.test("host secrets: the silence is remembered per core, never shared by two ports", async () => {
  const quiet = new StandInHost(silentAfter);
  const loud = new StandInHost(() => Promise.resolve("kept"));
  const one = new HostSecrets(true, quiet.ask, newId);
  const other = new HostSecrets(true, loud.ask, newId);
  await assertRejects(() => one.get(TARGET, 5), IOError);
  assertEquals(await other.get(TARGET, 5), "kept");
});
