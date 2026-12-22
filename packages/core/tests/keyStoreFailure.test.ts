/**
 * A key store's refusal carries safe facts alone (#1646): when a store, the credential store
 * behind it or a careless key store adapter repeats the secret it was handed in its own error (its
 * message, its context, its cause chain, a system error's words), the core's refusal holds none of
 * it. Each test proves the fake secret is nowhere: not in the refusal, its cause chain, its wire
 * form, the log, the crash log or the app snapshot, for the vault keys and the model keys both. No
 * real key is used: every secret here is made up or a random 32 bytes made for the test.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import {
  InvalidOperationError,
  IOError,
  isNotoriousError,
  NotFoundError,
  type NotoriousError,
  toWire,
  UnexpectedError,
} from "@notorious/validation/errors";
import { routeErrorLog, toLogEntry } from "@notorious/validation/errorReports";
import { AppCore } from "../src/appCore.ts";
import { ProviderStore } from "../src/providerStore.ts";
import { CrashLog, folderCrashFiles } from "../src/crashLog.ts";
import { CredentialKeyStore } from "../src/credentialKeyStore.ts";
import type { KeyStore } from "../src/keyStore.ts";
import { keyStoreFailure } from "../src/keyStoreFailure.ts";
import type { SecretPort } from "../src/secretPort.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";
import { ENCRYPTION_STAND_INS } from "./encryptionStandIns.ts";
import { SYNC_STAND_INS } from "./syncStandIns.ts";

/**
 * A made-up secret, never a real key: printable ASCII a model key may be, and a context id may be.
 */
const FAKE = "sk-FAKE-SECRET-0123456789-never-real";
const HOSTED = { kind: "hosted", address: "https://models.example.com/v1" };

/**
 * The ways a careless store fails with `secret` in its error, each a little worse: in its
 * message, in its context and cause chain, as a system error, as a forged safe failure, as no
 * error at all, and as an object whose every read gives the secret back.
 */
function leakyErrors(secret: string): readonly unknown[] {
  const words = `the store could not keep ${secret} (${FAKE})`;
  return [
    new IOError({ message: words, part: "shell" }),
    new IOError({
      message: words,
      part: "shell",
      context: { kept: secret, also: FAKE },
      cause: new UnexpectedError({ message: words, cause: new TypeError(words) }),
    }),
    new Deno.errors.PermissionDenied(words),
    new IOError({
      code: "key.store-failed",
      message: words,
      context: { failed: secret, origin: FAKE, system: secret, store: secret },
    }),
    words,
    { message: words, code: secret, cause: words, toString: () => words },
  ];
}

/**
 * A credential store over a map that refuses the requests `fails` names with `shape`, one of
 * `leakyErrors`, each repeating the secret it was handed or the one it keeps.
 */
function leakyPort() {
  const kept = new Map<string, string>();
  const fails = new Set<"put" | "get" | "remove">();
  const state = { shape: 0 };
  const refuse = (secret: string) => Promise.reject(leakyErrors(secret)[state.shape]);
  const port: SecretPort = {
    available: true,
    put: (target, secret) => {
      if (fails.has("put")) return refuse(secret);
      kept.set(target, secret);
      return Promise.resolve();
    },
    get: (target) => {
      if (fails.has("get")) return refuse(kept.get(target) ?? FAKE);
      return Promise.resolve(kept.get(target) ?? null);
    },
    remove: (target) => {
      if (fails.has("remove")) return refuse(kept.get(target) ?? FAKE);
      kept.delete(target);
      return Promise.resolve();
    },
  };
  return { port, kept, fails, state };
}

/**
 * Every text a failure leaves anywhere: each link of its cause chain read every way, its wire
 * form and its log entry.
 */
function textsOf(failure: unknown): string[] {
  const texts: string[] = [];
  let link: unknown = failure;
  for (let walked = 0; walked < 32 && link !== undefined && link !== null; walked += 1) {
    texts.push(String(link), JSON.stringify(link));
    if (link instanceof Error) {
      texts.push(link.message, link.name, link.stack ?? "");
      if (isNotoriousError(link)) texts.push(JSON.stringify(link.context));
      link = link.cause;
    } else {
      link = undefined;
    }
  }
  if (isNotoriousError(failure)) {
    texts.push(JSON.stringify(toWire(failure)), JSON.stringify(toLogEntry(failure)));
  }
  return texts;
}

/**
 * Fails when any of `secrets` is in any of `texts`, naming where.
 */
function assertNowhere(texts: readonly string[], secrets: readonly string[], where: string): void {
  for (const secret of secrets) {
    for (const text of texts) assertFalse(text.includes(secret), `${where} holds the secret`);
  }
}

/**
 * Every text the crash log holds once `failures` are recorded as crashes of the core, each on
 * its own and as the cause of the core's crash.
 */
async function crashLogTexts(root: string, failures: readonly NotoriousError[]): Promise<string[]> {
  const folder = join(root, "crashes");
  const log = new CrashLog({
    files: folderCrashFiles(folder),
    writer: "core",
    version: "0.0.0",
    report: () => {},
  });
  for (const failure of failures) {
    await log.record(failure, "retry");
    await log.record(new UnexpectedError({ code: "core.crashed", cause: failure }), "restart-core");
  }
  const read = await log.readSinceSeen();
  assert(read.entries.length > 0, "the crashes were recorded");
  const texts = [JSON.stringify(read)];
  for await (const entry of Deno.readDir(folder)) {
    texts.push(await Deno.readTextFile(join(folder, entry.name)));
  }
  return texts;
}

/**
 * Runs `run` in a fresh folder with the log routed into `lines`, and removes the folder after.
 */
async function withLog(run: (root: string, lines: string[]) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-kserr-" }));
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    await run(root, lines);
  } finally {
    unroute();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("key store failure: ordinary: only a code, the store, the request and registered codes are kept", () => {
  const failure = keyStoreFailure(
    new IOError({ code: "shell.keychain-failed", message: "the keychain refused" }),
    {
      message: "Notorious could not keep the key on this device.",
      store: "keychain",
      request: "put",
    },
  );
  assertEquals(failure.code, "key.store-failed");
  assertEquals(failure.part, "core");
  assertEquals(failure.severity, "recoverable");
  assertEquals(failure.cause, undefined);
  assertEquals(failure.context, {
    store: "keychain",
    request: "put",
    failed: "shell.keychain-failed",
  });
  // Wrapping a safe failure again keeps what it said, and still keeps no cause.
  const again = keyStoreFailure(failure, {
    message: "again",
    store: "credentialStore",
    request: "get",
    secret: "vault",
  });
  assertEquals(again.context, {
    store: "credentialStore",
    request: "get",
    secret: "vault",
    failed: "shell.keychain-failed",
  });
  assertEquals(again.cause, undefined);
});

Deno.test("key store failure: boundary: a cause chain gives its innermost code, a system error its class", () => {
  const facts = { message: "m", store: "credentialStore", request: "get" } as const;
  const chained = keyStoreFailure(
    new IOError({ code: "worker.refused", cause: new IOError({ code: "shell.keyring-failed" }) }),
    facts,
  );
  assertEquals(chained.context["failed"], "worker.refused");
  assertEquals(chained.context["origin"], "shell.keyring-failed");
  const system = keyStoreFailure(new Deno.errors.PermissionDenied("denied"), facts);
  assertEquals([system.context["failed"], system.context["system"]], [
    "system",
    "PermissionDenied",
  ]);
  for (const nothing of [undefined, null, 0, "", Symbol("x"), {}]) {
    assertEquals(keyStoreFailure(nothing, facts).context["failed"], "unknown");
  }
});

Deno.test("key store failure: hostile: the secret a careless store repeats is nowhere in the failure", async () => {
  const facts = {
    message: "m",
    store: "credentialManager",
    request: "put",
    secret: "model",
  } as const;
  await expectPrototypeUntouched(() => {
    for (const leaky of leakyErrors(FAKE)) {
      const failure = keyStoreFailure(leaky, facts);
      assertEquals(failure.cause, undefined);
      assertNowhere(textsOf(failure), [FAKE], "the failure");
    }
    // Prototype words as what failed never reach the context as anything but `unknown`.
    for (const word of PROTOTYPE_WORDS) {
      const forged = new IOError({ code: "key.store-failed", context: { failed: word } });
      assertEquals(keyStoreFailure(forged, facts).context["failed"], "unknown");
    }
    return Promise.resolve();
  });
});

/**
 * A core over `state` whose vault keys are kept through `port`, in `root`.
 */
function vaultCore(root: string, state: MemoryAppState, port: SecretPort): Promise<AppCore> {
  return AppCore.start({
    appState: state,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "journal"),
    secrets: port,
    pluginCommands: [SYNC_STAND_INS, ENCRYPTION_STAND_INS],
  }, () => newId());
}

/**
 * Waits until the open vault is encrypted, or fails after 30 seconds.
 */
async function untilEncrypted(core: AppCore): Promise<void> {
  for (let tries = 0; tries < 600; tries++) {
    const shown = (await core.snapshot()).encryption;
    if (shown?.state === "encrypted" && !shown.running) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new RangeError("the vault never became encrypted");
}

/**
 * The refusal `run` rejects with, checked to hold none of `secrets` anywhere, with the snapshot.
 */
async function refusedCleanly(
  core: AppCore,
  run: () => Promise<unknown>,
  secrets: readonly string[],
  starts: string,
): Promise<NotoriousError> {
  const refused = await assertRejects(run, InvalidOperationError);
  assert(refused.message.startsWith(starts), refused.message);
  assertNowhere(textsOf(refused), secrets, starts);
  const cause = refused.cause;
  assert(isNotoriousError(cause, "key.store-failed"), "the cause is built from safe facts");
  assertEquals(cause.cause, undefined);
  assertNowhere([JSON.stringify(await core.snapshot())], secrets, "the snapshot");
  return refused;
}

Deno.test("key store failure: vault keys: making, encrypting, showing, opening and unlocking leave the key nowhere", async () => {
  for (let shape = 0; shape < leakyErrors(FAKE).length; shape++) {
    await withLog(async (root, lines) => {
      const leaky = leakyPort();
      leaky.state.shape = shape;
      const failures = await vaultRefusals(root, leaky);
      const secrets = [FAKE, ...leaky.kept.values()];
      assertNowhere(lines, secrets, "the log");
      assertNowhere(await crashLogTexts(root, failures), secrets, "the crash log");
    });
  }
});

/**
 * Drives every path a vault key takes through a store that fails with the key in its error, and
 * answers each refusal and failure the core raised.
 */
async function vaultRefusals(
  root: string,
  leaky: ReturnType<typeof leakyPort>,
): Promise<NotoriousError[]> {
  const state = new MemoryAppState();
  const failures: NotoriousError[] = [];
  const core = await vaultCore(root, state, leaky.port);
  // Making an encrypted vault: the new key cannot be kept.
  leaky.fails.add("put");
  const create = () =>
    core.runCommand("app.vault.create", {
      name: "Secret",
      location: join(root, "Documents"),
      encrypted: true,
    });
  failures.push(await refusedCleanly(core, create, [FAKE], "No vault was made"));
  leaky.fails.clear();
  const shown = await core.createVault("Plans", join(root, "Documents"));
  const id = shown.vault?.id ?? "";
  const folder = shown.vault?.path ?? "";
  // Turning a plain vault encrypted: no key is kept yet, and the new one cannot be.
  leaky.fails.add("put");
  const encrypt = () => core.runCommand("app.vault.encrypt", {});
  failures.push(await refusedCleanly(core, encrypt, [FAKE], "Nothing was changed"));
  // Encrypted for real, then its key cannot be read back to show it.
  leaky.fails.clear();
  await core.runCommand("app.vault.encrypt", {});
  await untilEncrypted(core);
  const key = leaky.kept.get(`Notorious/vault/${id}`) ?? "";
  assertEquals(key.length, 43);
  leaky.fails.add("get");
  const show = () => core.runCommand("app.vault.key.show", {});
  failures.push(await refusedCleanly(core, show, [FAKE, key], "The key was not shown"));
  await core.close();
  // Opening it again and unlocking it on a device without its key, in a fresh core.
  failures.push(...await openAndUnlock(root, state, leaky, { id, folder, key }));
  return failures;
}

/**
 * Opens the encrypted vault through a store that cannot be read, then unlocks it on a device that
 * lost its key through a store that cannot keep it, and answers each refusal.
 */
async function openAndUnlock(
  root: string,
  state: MemoryAppState,
  leaky: ReturnType<typeof leakyPort>,
  vault: { id: string; folder: string; key: string },
): Promise<NotoriousError[]> {
  const core = await vaultCore(root, state, leaky.port);
  try {
    const opened = await assertRejects(() => core.openVault(vault.folder), InvalidOperationError);
    assertNowhere(textsOf(opened), [FAKE, vault.key], "the open's refusal");
    leaky.fails.clear();
    leaky.kept.delete(`Notorious/vault/${vault.id}`);
    await assertRejects(() => core.openVault(vault.folder), InvalidOperationError);
    leaky.fails.add("put");
    const unlock = () => core.runCommand("app.vault.unlock", { vault: vault.id, key: vault.key });
    const refused = await refusedCleanly(
      core,
      unlock,
      [FAKE, vault.key],
      "The vault was not opened",
    );
    // The failed unlock kept no vault key. This device's own signing key for the vault (ADR-0404
    // section 4, #2000) is a different secret kept beside it, so it alone may remain.
    const remaining = [...leaky.kept.keys()].filter((name) =>
      !name.startsWith("Notorious/device/")
    );
    assertEquals(remaining, []);
    // Put back, so the caller proves the key itself never reached the log.
    leaky.kept.set(`Notorious/vault/${vault.id}`, vault.key);
    return [opened, refused];
  } finally {
    leaky.fails.clear();
    await core.close();
  }
}

/**
 * The failure `run` rejects with, checked to hold the fake secret nowhere.
 */
async function failedCleanly(run: () => Promise<unknown>): Promise<NotoriousError> {
  const failure = await assertRejects(run, IOError);
  assertNowhere(textsOf(failure), [FAKE], "the model key's refusal");
  assertEquals(failure.cause, undefined);
  assert(isNotoriousError(failure, "key.store-failed"));
  return failure;
}

Deno.test("key store failure: model keys: adding, reading and removing through Credential Manager leave the key nowhere", async () => {
  for (let shape = 0; shape < leakyErrors(FAKE).length; shape++) {
    await withLog(async (root, lines) => {
      const leaky = leakyPort();
      leaky.state.shape = shape;
      const store = new CredentialKeyStore(leaky.port);
      const failures = await modelRefusals(root, store, leaky);
      assertNowhere(lines, [FAKE], "the log");
      assertNowhere(await crashLogTexts(root, failures), [FAKE], "the crash log");
    });
  }
});

/**
 * Providers over `state` and `keys`, with nothing else to let go of when one is removed.
 */
function providersOver(state: MemoryAppState, keys: KeyStore): ProviderStore {
  return new ProviderStore(state, keys, () => newId(), { forget: () => Promise.resolve() });
}

/**
 * Sets up a provider through a core whose store refuses with the key in its error, then reads and
 * removes a model's key through the same store, and answers each failure.
 */
async function modelRefusals(
  root: string,
  store: KeyStore,
  leaky: ReturnType<typeof leakyPort>,
): Promise<NotoriousError[]> {
  const failures: NotoriousError[] = [];
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: root,
    keyStore: store,
    pluginCommands: [AI_AGENT_STAND_INS],
  }, () => newId());
  try {
    leaky.fails.add("put");
    failures.push(
      await failedCleanly(() => core.runCommand("app.provider.add", { ...HOSTED, key: FAKE })),
    );
    assertNowhere([JSON.stringify(await core.snapshot())], [FAKE], "the snapshot");
  } finally {
    await core.close();
  }
  leaky.fails.clear();
  const providers = providersOver(new MemoryAppState(), store);
  const added = await providers.add({ ...HOSTED, key: FAKE });
  leaky.fails.add("get");
  // The read is logged and the person told the key is missing; the log is checked by the caller.
  await assertRejects(() => providers.credentials(added.id), NotFoundError);
  leaky.fails.add("remove");
  failures.push(await failedCleanly(() => providers.remove(added.id)));
  return failures;
}

Deno.test("key store failure: model keys: a careless key store of its own is told by safe facts too", async () => {
  await withLog(async (root, lines) => {
    const careless: KeyStore = {
      kind: "memory",
      put: (_model, key) => Promise.reject(leakyErrors(key)[1]),
      get: () => Promise.reject(leakyErrors(FAKE)[2]),
      has: () => Promise.resolve(true),
      remove: () => Promise.reject(leakyErrors(FAKE)[5]),
    };
    const providers = providersOver(new MemoryAppState(), careless);
    const failures = [await failedCleanly(() => providers.add({ ...HOSTED, key: FAKE }))];
    assertEquals(failures[0]?.context["store"], "memory");
    assertNowhere(lines, [FAKE], "the log");
    assertNowhere(await crashLogTexts(root, failures), [FAKE], "the crash log");
  });
});
