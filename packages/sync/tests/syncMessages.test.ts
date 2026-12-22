/**
 * The sync worker's messages (#1423): each read through its schema, answered by id, statuses told
 * with none, and nothing of the key or a secret in any reply, however the message is wrong.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { eventually, PROTOTYPE_WORDS } from "#test-kit";
import type { VaultStorage } from "@notorious/storage";
import { MemoryStorage } from "@notorious/storage/memory";
import { ownField } from "@notorious/validation";
import { type SyncReply, SyncWorkerState } from "../module.ts";
import { keyBytes, makeVault } from "./syncKit.ts";

const BACKEND = {
  kind: "s3",
  options: {
    endpoint: "http://127.0.0.1:9000",
    region: "us-east-1",
    bucket: "vault-bucket",
    accessKeyId: "AKIAEXAMPLE",
    secretAccessKey: "do-not-repeat-this-secret",
  },
};

/**
 * A worker over in-memory storage, its replies kept in `posted`.
 */
async function workerOf(): Promise<
  { state: SyncWorkerState; posted: SyncReply[]; remote: MemoryStorage }
> {
  const local = new MemoryStorage();
  await makeVault(local);
  const remote = new MemoryStorage();
  const posted: SyncReply[] = [];
  const state = new SyncWorkerState({
    openVault: () => Promise.resolve(local),
    openRecords: () => Promise.resolve(new MemoryStorage()),
    openBackend: (): Promise<VaultStorage> => Promise.resolve(remote),
  }, (reply) => posted.push(reply));
  return { state, posted, remote };
}

/**
 * The reply carrying `id`, once it has come.
 */
function replyTo(posted: readonly SyncReply[], id: number): Promise<SyncReply> {
  return eventually(() => posted.find((reply) => ownField(reply, "id") === id), `reply ${id}`);
}

const START = {
  type: "sync.start",
  id: 1,
  vault: "C:/Users/alex/Documents/My vault",
  records: "C:/Users/alex/AppData/Roaming/Notorious/sync/vault/backend",
  backend: BACKEND,
  key: keyBytes(),
};

Deno.test("sync messages: start, run and stop are answered by id, and statuses are told as they come", async () => {
  const { state, posted, remote } = await workerOf();
  assert(state.handle(START));
  assertEquals((await replyTo(posted, 1)).type, "sync.started");
  assert(state.handle({ type: "sync.run", id: 2, kind: "full" }));
  const ran = await replyTo(posted, 2);
  assertEquals(ran.type === "sync.ran" ? ran.status.state : null, "synced");
  assertEquals((await remote.list("")).length > 0, true, "the vault reached the backend");
  const states = posted.flatMap((reply) =>
    reply.type === "sync.status" ? [reply.status.state] : []
  );
  assert(states.includes("syncing") && states.includes("synced"));
  assert(state.handle({ type: "sync.stop", id: 3 }));
  assertEquals((await replyTo(posted, 3)).type, "sync.stopped");
  // After a stop a run is refused by its typed error.
  state.handle({ type: "sync.run", id: 4, kind: "push" });
  const refused = await replyTo(posted, 4);
  assertEquals(refused.type, "error");
});

Deno.test("sync messages: a second start, or a run before any start, is refused by id", async () => {
  const fresh = await workerOf();
  fresh.state.handle({ type: "sync.run", id: 7, kind: "push" });
  assertEquals((await replyTo(fresh.posted, 7)).type, "error");
  fresh.state.handle(START);
  await replyTo(fresh.posted, 1);
  fresh.state.handle({ ...START, id: 8 });
  const second = await replyTo(fresh.posted, 8);
  assertEquals(second.type, "error");
  fresh.state.handle({ type: "sync.stop", id: 9 });
  await replyTo(fresh.posted, 9);
});

Deno.test("sync messages: hostile: a wrong message is refused by its field, and no reply repeats the key or a secret", async () => {
  const { state, posted } = await workerOf();
  const wrong: unknown[] = [
    { ...START, key: keyBytes().subarray(0, 31) },
    { ...START, key: Array.from(keyBytes()) },
    { ...START, vault: "" },
    { ...START, vault: "x".repeat(5000) },
    { ...START, backend: { ...BACKEND, kind: "ftp" } },
    { ...START, backend: { kind: "s3", options: { ...BACKEND.options, endpoint: 7 } } },
    { ...START, id: -1 },
    { ...START, timing: { fullEveryMs: 0, pushEveryMs: 1, retryFirstMs: 1, retryMostMs: 1 } },
    { type: "sync.run", id: 1, kind: "everything" },
    { type: "sync.stop" },
  ];
  for (const message of wrong) assert(state.handle(message));
  assertEquals(posted.length, wrong.length);
  for (const reply of posted) {
    assertEquals(reply.type, "error");
    assertEquals(ownField(reply, "id"), null);
    const text = JSON.stringify(reply);
    assertFalse(text.includes("do-not-repeat-this-secret"), text);
    assertFalse(text.includes(String(Array.from(keyBytes()))), text);
  }
});

Deno.test("sync messages: hostile: a message that is not the worker's own is left for the next handler", async () => {
  const { state, posted } = await workerOf();
  const others: unknown[] = [
    { type: "ping", id: 1 },
    { type: "model.complete", id: 1 },
    null,
    "sync.start",
    Object.create({ type: "sync.start" }),
    ...PROTOTYPE_WORDS.map((type) => ({ type, id: 1 })),
  ];
  for (const message of others) assertFalse(state.handle(message));
  assertEquals(posted, []);
});
