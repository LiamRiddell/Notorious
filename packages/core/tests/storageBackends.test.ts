/**
 * @module
 * Storage backends in the core (#1424, ADR-0333): `app.storage.add` keeps a backend's kind,
 * address and bucket in app state and its credentials and the vault's sync key in Credential
 * Manager, and nowhere else; the snapshot lists the backends with their status and no secret;
 * test, pause and remove act on one backend of the open vault; the network grant names only the
 * hosts the person added and has not paused. Refusals say one sentence that never holds a
 * secret, a computer without Credential Manager keeps no backend, a damaged list reads as none,
 * and nothing is written into the vault folder.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import type { StorageProbe, StorageProbeOutcome } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { NO_SECRETS, type SecretPort } from "../src/secretPort.ts";
import {
  CREDENTIALS_MISSING,
  MAX_STORAGE_SETTING_LENGTH,
  readKeptBackends,
  STORAGE_SETTING,
  StorageBackends,
} from "../src/storageBackends.ts";
import {
  newSyncKey,
  STORAGE_SECRETS_FAILED,
  STORAGE_UNAVAILABLE,
  StorageSecrets,
} from "../src/storageSecrets.ts";
import { PROBE_UNREACHABLE, type StorageProber } from "../src/storageProbePort.ts";
import { standInSecrets } from "./fixtures/standInSecrets.ts";
import { SYNC_STAND_INS } from "./syncStandIns.ts";

const VAULT = "01JB8Q00000000000000000VA1";
const OTHER_VAULT = "01JB8Q00000000000000000VA2";
const SECRET = "wJalrXUtnFEMI-SECRETKEY-EXAMPLE";
const S3 = {
  kind: "s3",
  endpoint: "https://s3.eu-west-1.amazonaws.com",
  region: "eu-west-1",
  bucket: "team-notes",
  user: "AKIAEXAMPLE",
  secret: SECRET,
} as const;
const DAV = {
  kind: "webdav",
  endpoint: "https://cloud.example.com/remote.php/dav/files/alex/Notorious/",
  user: "alex",
  secret: "app password SECRETKEY",
} as const;

/**
 * A prober that records every backend it is given and answers `outcome`.
 */
function recordingProber(outcome: StorageProbeOutcome) {
  const asked: StorageProbe[] = [];
  const prober: StorageProber = {
    available: true,
    probe: (backend) => {
      asked.push(backend);
      return Promise.resolve(outcome);
    },
  };
  return { asked, prober };
}

/**
 * The backends over a fresh state and stand-in Credential Manager.
 */
function keeper(port?: SecretPort, prober?: StorageProber) {
  const state = new MemoryAppState();
  const secrets = standInSecrets();
  const backends = new StorageBackends({
    state,
    secrets: new StorageSecrets(port ?? secrets.port),
    ...(prober === undefined ? {} : { prober }),
    newId: () => newId(),
    now: () => new Date("2026-11-03T10:00:00.000Z"),
  });
  return { state, kept: secrets.kept, asked: secrets.asked, backends };
}

/**
 * The message of a rejection.
 */
async function refusal(promise: Promise<unknown>): Promise<string> {
  const failure = await assertRejects(() => promise);
  return failure instanceof Error ? failure.message : String(failure);
}

Deno.test("storage: adding keeps the credentials and a sync key in Credential Manager and the rest in app state", async () => {
  const { state, kept, backends } = keeper();
  await backends.add(VAULT, S3);
  const view = await backends.view(VAULT);
  assertEquals(view.available, true);
  assertEquals(view.keyKept, true);
  const added = present(view.backends[0], "the backend");
  assertEquals({ ...added, id: "" }, {
    id: "",
    kind: "s3",
    endpoint: S3.endpoint,
    region: S3.region,
    bucket: S3.bucket,
    paused: false,
    status: { state: "waiting", reason: null, at: null },
  });
  assertEquals(
    JSON.parse(present(kept.get(`Notorious/storage/${added.id}`))),
    { user: S3.user, secret: SECRET },
  );
  const key = present(kept.get(`Notorious/vault/${VAULT}`));
  assertEquals(key.length, 43);
  const setting = String(await state.getSetting(STORAGE_SETTING));
  assertFalse(setting.includes("SECRETKEY"), "app state holds no secret");
  assertFalse(setting.includes(S3.user), "nor the access key id");
  assertFalse(setting.includes(key), "nor the sync key");
  // A WebDAV folder keeps no region or bucket.
  await backends.add(VAULT, DAV);
  const dav = present((await backends.view(VAULT)).backends[1]);
  assertEquals([dav.region, dav.bucket], [null, null]);
  // A second backend of the vault keeps the one sync key.
  assertEquals(kept.get(`Notorious/vault/${VAULT}`), key);
});

Deno.test("storage: the view asks Credential Manager once at most, and never for a vault with no backend", async () => {
  const { asked, backends } = keeper();
  for (let i = 0; i < 5; i += 1) await backends.view(VAULT);
  assertEquals(asked, [], "a snapshot never waits on a worker for nothing");
  await backends.add(VAULT, S3);
  const before = asked.length;
  for (let i = 0; i < 5; i += 1) assert((await backends.view(VAULT)).keyKept);
  assertEquals(asked.length, before, "what adding learned is remembered");
  // A core started again with a backend already kept asks once and remembers.
  const fresh = standInSecrets();
  const again = new StorageBackends({
    state: await stateOf(backends),
    secrets: new StorageSecrets(fresh.port),
    newId: () => newId(),
  });
  for (let i = 0; i < 3; i += 1) assertEquals((await again.view(VAULT)).keyKept, false);
  assertEquals(fresh.asked, [`get Notorious/vault/${VAULT}`]);
});

/**
 * A fresh app state holding what `backends` keeps.
 */
async function stateOf(backends: StorageBackends): Promise<MemoryAppState> {
  const state = new MemoryAppState();
  await state.setSetting(STORAGE_SETTING, JSON.stringify(await backends.kept()));
  return state;
}

Deno.test("storage: a sync key copied from another device is kept, and another one is refused", async () => {
  const { kept, backends } = keeper();
  const copied = newSyncKey();
  await backends.add(VAULT, { ...S3, syncKey: copied });
  assertEquals(kept.get(`Notorious/vault/${VAULT}`), copied);
  assertEquals(await backends.syncKey(VAULT), copied);
  const message = await refusal(backends.add(VAULT, { ...DAV, syncKey: newSyncKey() }));
  assert(message.includes("another sync key"), message);
  assertEquals((await backends.view(VAULT)).backends.length, 1, "nothing was added");
  // The same key again is no conflict.
  await backends.add(VAULT, { ...DAV, syncKey: copied });
  assertEquals((await backends.view(VAULT)).backends.length, 2);
  await assertRejects(() => backends.syncKey(OTHER_VAULT), Error, "Add a backend first");
});

Deno.test("storage: each vault has its own backends, at most four, and no repeat", async () => {
  const { backends } = keeper();
  await backends.add(VAULT, S3);
  assert((await refusal(backends.add(VAULT, S3))).includes("already added"));
  // The same bucket for another vault is that vault's own.
  await backends.add(OTHER_VAULT, S3);
  assertEquals((await backends.view(OTHER_VAULT)).backends.length, 1);
  for (const bucket of ["notes-b", "notes-c", "notes-d"]) {
    await backends.add(VAULT, { ...S3, bucket });
  }
  const message = await refusal(backends.add(VAULT, { ...S3, bucket: "notes-e" }));
  assert(message.includes("at most 4"), message);
  assertEquals((await backends.view(VAULT)).backends.length, 4);
});

Deno.test("storage: test sends the credentials to the prober and shows its outcome", async () => {
  const reached = recordingProber({ ok: true, state: null, reason: null });
  const { backends } = keeper(undefined, reached.prober);
  await backends.add(VAULT, S3);
  const id = present((await backends.view(VAULT)).backends[0]).id;
  const status = await backends.test(VAULT, id);
  assertEquals(status, { state: "reached", reason: null, at: "2026-11-03T10:00:00.000Z" });
  assertEquals(reached.asked, [{
    kind: "s3",
    endpoint: S3.endpoint,
    region: S3.region,
    bucket: S3.bucket,
    user: S3.user,
    secret: SECRET,
  }]);
  assertEquals(present((await backends.view(VAULT)).backends[0]).status.state, "reached");
});

Deno.test("storage: a refusing or unreachable backend says why in one sentence", async () => {
  const reason = "The bucket refused the access key: InvalidAccessKeyId.";
  const refused = recordingProber({ ok: false, state: "refused", reason });
  const { backends } = keeper(undefined, refused.prober);
  await backends.add(VAULT, S3);
  const id = present((await backends.view(VAULT)).backends[0]).id;
  assertEquals((await backends.test(VAULT, id)).reason, reason);
  // With no prober at all, the backend reads as unreachable.
  const alone = keeper();
  await alone.backends.add(VAULT, S3);
  const lone = present((await alone.backends.view(VAULT)).backends[0]).id;
  assertEquals(await alone.backends.test(VAULT, lone), {
    state: "offline",
    reason: PROBE_UNREACHABLE,
    at: "2026-11-03T10:00:00.000Z",
  });
});

Deno.test("storage: a backend whose credentials are gone is refused by name and not probed", async () => {
  const probing = recordingProber({ ok: true, state: null, reason: null });
  const { kept, backends } = keeper(undefined, probing.prober);
  await backends.add(VAULT, S3);
  const id = present((await backends.view(VAULT)).backends[0]).id;
  kept.delete(`Notorious/storage/${id}`);
  assertEquals((await backends.test(VAULT, id)).reason, CREDENTIALS_MISSING);
  assertEquals(probing.asked, []);
});

Deno.test("storage: pausing takes a backend's host out of the grant, and carrying on puts it back", async () => {
  const probing = recordingProber({ ok: true, state: null, reason: null });
  const { backends } = keeper(undefined, probing.prober);
  await backends.add(VAULT, S3);
  await backends.add(VAULT, DAV);
  await backends.add(OTHER_VAULT, { ...S3, endpoint: "https://other.example.com" });
  const [s3, dav] = (await backends.view(VAULT)).backends;
  assertEquals(await backends.grant(VAULT), [
    "cloud.example.com:443",
    "s3.eu-west-1.amazonaws.com:443",
  ]);
  await backends.setPaused(VAULT, present(s3).id, true);
  assertEquals(await backends.grant(VAULT), ["cloud.example.com:443"]);
  const paused = present((await backends.view(VAULT)).backends[0]);
  assertEquals([paused.paused, paused.status.state], [true, "paused"]);
  // A paused backend is reached by nothing, a test included.
  assert((await refusal(backends.test(VAULT, present(s3).id))).includes("paused"));
  assertEquals(probing.asked, []);
  // A status the sync worker reports late does not unpause it.
  backends.setStatus(present(s3).id, { state: "synced", reason: null, at: null });
  assertEquals(present((await backends.view(VAULT)).backends[0]).status.state, "paused");
  await backends.setPaused(VAULT, present(s3).id, false);
  assertEquals((await backends.grant(VAULT)).length, 2);
  assertEquals(present((await backends.view(VAULT)).backends[0]).status.state, "waiting");
  assertEquals(present(dav).kind, "webdav");
});

Deno.test("storage: removing deletes the credentials first and keeps the vault's sync key", async () => {
  const { kept, backends } = keeper();
  await backends.add(VAULT, S3);
  const id = present((await backends.view(VAULT)).backends[0]).id;
  await backends.remove(VAULT, id);
  assertFalse(kept.has(`Notorious/storage/${id}`));
  assert(kept.has(`Notorious/vault/${VAULT}`), "files already sealed still need it");
  assertEquals((await backends.view(VAULT)).backends, []);
  assertEquals(await backends.grant(VAULT), []);
  assert((await refusal(backends.remove(VAULT, id))).includes("not added"));
});

Deno.test("storage: hostile: one vault never reaches another's backend", async () => {
  const { backends } = keeper();
  await backends.add(OTHER_VAULT, S3);
  const theirs = present((await backends.view(OTHER_VAULT)).backends[0]).id;
  for (
    const act of [
      () => backends.test(VAULT, theirs),
      () => backends.setPaused(VAULT, theirs, true),
      () => backends.remove(VAULT, theirs),
    ]
  ) {
    assert((await refusal(act())).includes("not added"));
  }
  assertEquals((await backends.view(OTHER_VAULT)).backends.length, 1);
});

Deno.test("storage: hostile: a store that fails says one fixed sentence and keeps no entry", async () => {
  const leaky = standInSecrets({ failPut: [2] });
  const { backends } = keeper(leaky.port);
  const message = await refusal(backends.add(VAULT, S3));
  assertEquals(message, STORAGE_SECRETS_FAILED);
  assertFalse(message.includes("SECRETKEY"));
  assertEquals((await backends.view(VAULT)).backends, []);
  // Every request failing reads as no key kept, not as a failed snapshot.
  const broken = keeper(standInSecrets({ fail: true }).port);
  assertEquals((await broken.backends.view(VAULT)).keyKept, false);
});

Deno.test("storage: hostile: without Credential Manager no backend is kept, in one sentence", async () => {
  const { state, backends } = keeper(NO_SECRETS);
  assertEquals(await refusal(backends.add(VAULT, S3)), STORAGE_UNAVAILABLE);
  assertEquals(await state.getSetting(STORAGE_SETTING), undefined);
  assertEquals(await backends.view(VAULT), { available: false, keyKept: false, backends: [] });
});

Deno.test("storage: hostile: credentials or a key another program left are never handed on", async () => {
  const secrets = new StorageSecrets(standInSecrets({ answer: "not json <script>" }).port);
  await assertRejects(() => secrets.credentials(newId()), Error, STORAGE_SECRETS_FAILED);
  await assertRejects(() => secrets.syncKey(VAULT), Error, STORAGE_SECRETS_FAILED);
  // A hostile id makes no name, and the store is never asked.
  const stand = standInSecrets();
  const named = new StorageSecrets(stand.port);
  for (const id of [...PROTOTYPE_WORDS, "../x", VAULT.toLowerCase()]) {
    await assertRejects(() => named.credentials(id), Error, STORAGE_SECRETS_FAILED);
    await assertRejects(() => named.putSyncKey(id, newSyncKey()));
  }
  await assertRejects(() => named.putSyncKey(VAULT, "short"), Error, STORAGE_SECRETS_FAILED);
  assertEquals(stand.asked, []);
});

Deno.test("storage: hostile: a backend that does not fit its kind is refused before anything is kept", async () => {
  const { asked, backends } = keeper();
  for (
    const input of [
      { ...S3, endpoint: "https://s3.аmazonaws.com" },
      { ...S3, endpoint: "https://AKIA:SECRETKEY@s3.amazonaws.com" },
      { ...S3, secret: "has a space SECRETKEY" },
      { ...DAV, endpoint: "http://cloud.example.com/" },
    ]
  ) {
    const message = await refusal(backends.add(VAULT, input));
    assertFalse(message.includes("SECRETKEY"), message);
  }
  assertEquals(asked, [], "Credential Manager was never asked");
});

Deno.test("storage: a damaged list reads as no backends", async () => {
  for (
    const value of [
      undefined,
      null,
      "",
      "not json",
      "{}",
      JSON.stringify([{ id: "x" }]),
      `[${"0,".repeat(MAX_STORAGE_SETTING_LENGTH)}0]`,
      JSON.stringify([{ ...S3, id: newId(), vault: VAULT, paused: false, extra: "__proto__" }]),
    ]
  ) {
    assertEquals(readKeptBackends(value), []);
  }
  await expectPrototypeUntouched(() =>
    readKeptBackends('[{"__proto__":{"polluted":true},"id":"x"}]')
  );
});

/**
 * A core with the backends' secrets in `port` and tests answered by `prober`, closed after `run`.
 */
async function withCore(
  port: SecretPort,
  prober: StorageProber,
  run: (core: AppCore, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-storage-" }));
  const state = new MemoryAppState();
  const core = await AppCore.start(
    {
      appState: state,
      person: "Sam",
      defaultLocation: root,
      secrets: port,
      storageProber: prober,
      pluginCommands: [SYNC_STAND_INS],
    },
    () => newId(),
  );
  try {
    await run(core, root);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Every file under a folder, with its text.
 */
async function textsUnder(folder: string): Promise<string[]> {
  const texts: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) texts.push(...await textsUnder(path));
    else texts.push(new TextDecoder("latin1").decode(await Deno.readFile(path)));
  }
  return texts;
}

/**
 * Every file under a folder with its text, read again from the start when a file went between being
 * listed and read: an open vault writes a file beside its place and renames it there, so the text is
 * under another name a moment later and must not be missed.
 */
async function settledTextsUnder(folder: string): Promise<string[]> {
  for (let attempt = 1;; attempt += 1) {
    try {
      return await textsUnder(folder);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound) || attempt === 20) throw error;
      await new Promise((done) => setTimeout(done, 50));
    }
  }
}

Deno.test("storage: the commands act on the open vault and the snapshot holds no secret", async () => {
  const secrets = standInSecrets();
  const probing = recordingProber({ ok: false, state: "refused", reason: "Access denied." });
  await withCore(secrets.port, probing.prober, async (core, root) => {
    await assertRejects(() => core.runCommand("app.storage.add", S3), Error, "Open a vault first");
    await core.createVault("My vault", root);
    const added = await core.runCommand("app.storage.add", S3);
    const storage = present("storage" in added ? added.storage : null, "the storage");
    const backend = present(storage.backends[0]);
    const tested = await core.runCommand("app.storage.test", { backend: backend.id });
    assert("storage" in tested);
    assertEquals(tested.storage?.backends[0]?.status.reason, "Access denied.");
    const shown = await core.runCommand("app.storage.key.show", {});
    assert("key" in shown && shown.key.length === 43);
    const snapshot = JSON.stringify(await core.snapshot());
    assertFalse(snapshot.includes("SECRETKEY"), "the snapshot holds no secret");
    assertFalse(snapshot.includes(shown.key), "nor the sync key");
    await core.runCommand("app.storage.pause", { backend: backend.id, paused: true });
    await core.runCommand("app.storage.remove", { backend: backend.id });
    assertEquals((await core.snapshot()).storage?.backends, []);
    // Nothing of the backend reached the vault folder.
    for (const text of await settledTextsUnder(root)) {
      assertFalse(text.includes("SECRETKEY"));
      assertFalse(text.includes(shown.key));
    }
  });
});

Deno.test("storage: hostile: the commands refuse input of the wrong shape by name", async () => {
  await withCore(
    standInSecrets().port,
    recordingProber({ ok: true, state: null, reason: null }).prober,
    async (core, root) => {
      await core.createVault("My vault", root);
      for (
        const input of [
          { ...S3, extra: true },
          { ...S3, kind: "__proto__" },
          { ...S3, secret: "x".repeat(2_000) },
        ]
      ) {
        await assertRejects(() => core.runCommand("app.storage.add", input));
      }
      for (const backend of [...PROTOTYPE_WORDS, "", "x".repeat(26)]) {
        await assertRejects(() => core.runCommand("app.storage.test", { backend }));
        await assertRejects(() => core.runCommand("app.storage.remove", { backend }));
      }
      assertEquals((await core.snapshot()).storage?.backends, []);
    },
  );
});
