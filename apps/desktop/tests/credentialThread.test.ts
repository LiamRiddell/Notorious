/**
 * Keeping secrets in the computer's credential store for the core (#1439, #1462): the credential
 * worker's fence, read from its permissions as fence.test.ts reads the core's; one worker per request, one
 * at a time, closed after each; a name or a secret that is not one refused before any worker
 * starts; and every failure one fixed sentence. Credential Manager is a stand-in worker here; the
 * worker's own code runs for real without the FFI grant, where it must refuse honestly. A run
 * granted the worker's two libraries also starts the fenced worker for real, and with
 * NOTORIOUS_CREDENTIAL_TEST=1 runs the real core end to end, moving one key of a fresh model id
 * into Credential Manager and deleting it after.
 */
import { assert, assertEquals, assertObjectMatch, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  CREDENTIAL_LIBRARIES,
  credentialAccess,
  credentialPlatform,
  CREDENTIALS_UNAVAILABLE,
  loadCredentialCalls,
  NO_KEYRING,
} from "@notorious/shell";
import {
  eventually,
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
  VALUE_EDGES,
} from "#test-kit";
import { newId } from "@notorious/vault";
import { recordOf } from "@notorious/core/testing";
import { ProtocolError, readMessageId, WorkerChannel, type WorkerLike } from "@notorious/protocol";
import {
  KEY_FILE,
  type RunningThread,
  SECRETS_FAILED,
  startThread,
  threadPermissions,
} from "@notorious/core";
import { ArgumentError, IOError, NotSupportedError } from "@notorious/validation/errors";
import { CREDENTIAL_THREAD, credentialsAvailable, CredentialStore } from "../credentialThread.ts";
import { CoreHost } from "../coreHost.ts";

const TARGET = "Notorious/model/01JB8Q00000000000000000MD1";
const SECRET = "sk-SECRET-0123456789";

/**
 * A stand-in for the credential worker's thread: it answers every call with what `answer` says,
 * after `wait`, and records what it was asked and how often it was closed.
 */
class CredentialStandIn implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly asked: Readonly<Record<string, unknown>>[] = [];
  closed = 0;

  constructor(
    readonly answer: (message: Readonly<Record<string, unknown>>) => unknown,
    readonly wait: Promise<void>,
  ) {}

  postMessage(message: Readonly<Record<string, unknown>>): void {
    this.asked.push(message);
    const id = readMessageId(message);
    const data = this.answer(message);
    const reply = typeof data === "object" && data !== null && "type" in data
      ? { ...data, id }
      : { type: "credential.reply", id, value: data };
    void this.wait.then(() => this.onmessage?.(new MessageEvent("message", { data: reply })));
  }

  terminate(): void {
    this.closed++;
  }
}

/**
 * A store over stand-in workers that keep secrets in a map, each request in a worker of its own;
 * `starts` counts the workers started and `open` the ones not yet closed.
 */
function storeOver(
  answer?: (message: Readonly<Record<string, unknown>>) => unknown,
  wait: Promise<void> = Promise.resolve(),
) {
  const kept = new Map<string, string>();
  const workers: CredentialStandIn[] = [];
  let open = 0;
  let mostOpen = 0;
  // Each worker keeps in the one map, as Credential Manager is one store for every worker.
  const keeping = (message: Readonly<Record<string, unknown>>): unknown => {
    const target = String(message["target"]);
    if (message["type"] === "credential.read") return { secret: kept.get(target) ?? null };
    if (message["type"] === "credential.write") kept.set(target, String(message["secret"]));
    if (message["type"] === "credential.remove") kept.delete(target);
    return { done: true };
  };
  const start = () => {
    const worker = new CredentialStandIn(answer ?? keeping, wait);
    workers.push(worker);
    open += 1;
    mostOpen = Math.max(mostOpen, open);
    const terminate = worker.terminate.bind(worker);
    worker.terminate = () => {
      open -= 1;
      terminate();
    };
    const thread: RunningThread = {
      specification: CREDENTIAL_THREAD,
      channel: new WorkerChannel(worker),
    };
    return Promise.resolve(thread);
  };
  return {
    store: new CredentialStore(true, start),
    kept,
    workers,
    mostOpen: () => mostOpen,
  };
}

Deno.test("credential thread: the worker may load Credential Manager's two libraries and read only its own code", () => {
  const permissions = threadPermissions(CREDENTIAL_THREAD, {
    vault: "C:/vault",
    searchIndex: "C:/x",
  });
  assertEquals(CREDENTIAL_THREAD.role, "credential");
  // The libraries or the one program are those of the system the test runs on.
  const access = credentialAccess(credentialPlatform());
  assertEquals(permissions.ffi, access.ffi.length === 0 ? false : [...access.ffi]);
  assertEquals(permissions.run, access.run.length === 0 ? false : [...access.run]);
  if (Deno.build.os === "windows") {
    assertEquals(permissions.ffi, Object.values(CREDENTIAL_LIBRARIES));
    assertEquals(permissions.ffi, [
      "C:/Windows/System32/advapi32.dll",
      "C:/Windows/System32/kernel32.dll",
    ]);
  }
  assertEquals(permissions.write, false);
  assertEquals(permissions.net, false);
  assertEquals(permissions.env, false);
  assertEquals(permissions.sys, false);
  const read = permissions.read;
  assert(Array.isArray(read), "the credential worker reads a list of paths");
  assertEquals(read.some((path) => String(path).includes("vault")), false, "never the vault");
  assertEquals(read.some((path) => String(path).includes("search")), false, "nor the index");
});

Deno.test("credential thread: a secret is kept, read back and deleted, each in a worker of its own", async () => {
  const { store, kept, workers } = storeOver();
  assert(store.available);
  await store.put(TARGET, SECRET);
  assertEquals(kept.get(TARGET), SECRET);
  assertEquals(await store.get(TARGET), SECRET);
  await store.remove(TARGET);
  assertEquals(await store.get(TARGET), null);
  assertEquals(workers.length, 4, "one worker for each request");
  assert(workers.every((worker) => worker.closed === 1), "each closed after its answer");
  assertObjectMatch(workers[0]?.asked[0] ?? {}, {
    type: "credential.write",
    target: TARGET,
    secret: SECRET,
  });
  assertObjectMatch(workers[1]?.asked[0] ?? {}, { type: "credential.read", target: TARGET });
  assertObjectMatch(workers[2]?.asked[0] ?? {}, { type: "credential.remove", target: TARGET });
});

Deno.test("credential thread: requests take turns, so one credential worker runs at a time", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const over = storeOver(undefined, held);
  const writes = ["a", "b", "c"].map((secret) => over.store.put(TARGET, `sk-${secret}`));
  release();
  await Promise.all(writes);
  assertEquals(over.mostOpen(), 1);
  assertEquals(over.kept.get(TARGET), "sk-c", "in the order they were asked");
});

Deno.test("credential thread: hostile: a name or a secret that is not one starts no worker", async () => {
  const { store, workers } = storeOver();
  await expectPrototypeUntouched(async () => {
    const names = [
      ...PROTOTYPE_WORDS,
      "Other/model/01JB8Q00000000000000000MD1",
      `${TARGET}/..`,
      "Notorious/model/\u0430JB8Q00000000000000000MD1",
      "",
    ];
    for (const name of names) {
      await assertRejects(() => store.get(name), ArgumentError);
      await assertRejects(() => store.remove(name), ArgumentError);
      await assertRejects(() => store.put(name, SECRET), ArgumentError);
    }
    for (const secret of ["", "x".repeat(1_281), "a\uD800"]) {
      const failure = await assertRejects(() => store.put(TARGET, secret), ArgumentError);
      assert(!failure.message.includes(secret.slice(0, 20)) || secret === "");
    }
  });
  assertEquals(workers.length, 0);
});

Deno.test("credential thread: hostile: an answer that is not one, or a refusal in the worker's words, is the one fixed sentence", async () => {
  const answers: unknown[] = [
    ...VALUE_EDGES,
    { secret: 3 },
    { secret: "x".repeat(1_281) },
    { done: false },
    { type: "error", code: "handler_failed", message: `Windows said ${SECRET}` },
  ];
  for (const answer of answers) {
    const { store, workers } = storeOver(() => answer);
    const failure = await assertRejects(() => store.get(TARGET), IOError);
    assertEquals(failure.message, SECRETS_FAILED);
    assertEquals(workers[0]?.closed, 1, "the worker is closed whatever it answered");
  }
});

Deno.test("credential thread: a worker that fails to start leaves the store free for the next request", async () => {
  let tries = 0;
  const store = new CredentialStore(true, () => {
    tries++;
    if (tries === 1) return Promise.reject(new Error(`no worker for ${SECRET}`));
    const worker = new CredentialStandIn(() => ({ secret: "sk-kept" }), Promise.resolve());
    return Promise.resolve({
      specification: CREDENTIAL_THREAD,
      channel: new WorkerChannel(worker),
    });
  });
  const failure = await assertRejects(() => store.get(TARGET), IOError);
  assertEquals(failure.message, SECRETS_FAILED);
  assertEquals(await store.get(TARGET), "sk-kept");
});

Deno.test("credential thread: where Credential Manager cannot be reached, every request is refused without a worker", async () => {
  let started = false;
  const store = new CredentialStore(false, () => {
    started = true;
    return Promise.reject(new Error("never"));
  });
  for (
    const run of [
      () => store.get(TARGET),
      () => store.put(TARGET, SECRET),
      () => store.remove(TARGET),
    ]
  ) {
    await assertRejects(run, NotSupportedError, SECRETS_FAILED);
  }
  assertEquals(started, false);
  // The tests run without --allow-ffi, so on Windows the real check says the same: a run granted
  // both of the worker's libraries, as the app is, can reach it. On Linux the program is granted
  // by --allow-run, and nothing else is needed.
  const granted = Object.values(CREDENTIAL_LIBRARIES).every((path) =>
    Deno.permissions.querySync({ name: "ffi", path }).state === "granted"
  );
  const programGranted =
    Deno.permissions.querySync({ name: "run", command: "secret-tool" }).state === "granted";
  const expected = Deno.build.os === "windows"
    ? granted
    : Deno.build.os === "linux"
    ? programGranted
    : false;
  assertEquals(credentialsAvailable(), expected);
});

/**
 * A store on `platform` whose workers answer every request with `answer`, and how many were
 * started.
 */
function probedStore(
  platform: "windows" | "macos" | "linux",
  answer: (message: Readonly<Record<string, unknown>>) => unknown,
) {
  let starts = 0;
  const start = () => {
    starts += 1;
    const worker = new CredentialStandIn(answer, Promise.resolve());
    return Promise.resolve<RunningThread>({
      specification: CREDENTIAL_THREAD,
      channel: new WorkerChannel(worker),
    });
  };
  return { store: new CredentialStore(true, start, platform), starts: () => starts };
}

const NO_KEYRING_ANSWER = (): unknown => ({
  type: "error",
  code: "handler_failed",
  message: NO_KEYRING,
});

Deno.test("credential thread: on Linux the probe finds there is no keyring, and the store is then not available (#1462)", async () => {
  const { store, starts } = probedStore("linux", NO_KEYRING_ANSWER);
  assert(store.available);
  await store.probe();
  assertEquals(starts(), 1, "one worker asked once");
  assertEquals(store.available, false);
  // Nothing starts another worker: every request is refused by name.
  await assertRejects(() => store.get(TARGET), NotSupportedError, SECRETS_FAILED);
  assertEquals(starts(), 1);
});

Deno.test("credential thread: on Linux a keyring that answers, or fails otherwise, leaves the store available (#1462)", async () => {
  const answering = probedStore("linux", () => ({ secret: null }));
  await answering.store.probe();
  assert(answering.store.available);
  const odd = probedStore("linux", () => ({
    type: "error",
    code: "handler_failed",
    message: "The keyring could not keep the secret.",
  }));
  await odd.store.probe();
  assert(odd.store.available, "a keyring that may start later is not given up on");
});

Deno.test("credential thread: the probe asks nothing on Windows and macOS, or of a store that is not available (#1462)", async () => {
  for (const platform of ["windows", "macos"] as const) {
    const { store, starts } = probedStore(platform, NO_KEYRING_ANSWER);
    await store.probe();
    assertEquals(starts(), 0, platform);
    assert(store.available);
  }
  let started = false;
  const unavailable = new CredentialStore(false, () => {
    started = true;
    return Promise.reject(new Error("never"));
  }, "linux");
  await unavailable.probe();
  assertEquals(started, false);
});

Deno.test("credential thread: the worker is granted its system's libraries or its one program, and nothing more (#1462)", () => {
  for (const platform of ["windows", "macos", "linux"] as const) {
    const access = credentialAccess(platform);
    assertEquals(access.ffi.length > 0, platform !== "linux", platform);
    assertEquals(access.run, platform === "linux" ? ["secret-tool"] : [], platform);
  }
  assertEquals(credentialsAvailable(null), false);
  // A system whose libraries or program are not granted to this run cannot reach its store.
  assertEquals(credentialsAvailable("macos"), false);
  // The run is granted the right to run programs, so the answer is whatever it was granted.
  assertEquals(
    credentialsAvailable("linux"),
    Deno.permissions.querySync({ name: "run", command: "secret-tool" }).state === "granted",
  );
});

Deno.test("credential thread: the real worker, started without the grant, answers as its role and refuses by name", async () => {
  const unfenced = { ...CREDENTIAL_THREAD, access: () => ({ read: [], write: [] }) };
  const thread = await startThread(unfenced, { vault: "", searchIndex: "" });
  try {
    await assertRejects(
      () => thread.channel.call({ type: "credential.read", target: TARGET }, []),
      Error,
      "not available",
    );
    // A name not of Notorious's is refused too.
    await assertRejects(
      () => thread.channel.call({ type: "credential.read", target: "Other/x/y" }, []),
      Error,
    );
  } finally {
    thread.channel.close();
  }
});

Deno.test({
  name:
    "credential thread: the real worker, fenced as the app starts it, is accepted and answers from Credential Manager",
  // Only a run granted the two libraries, as the app is, can start the fenced worker.
  ignore: !credentialsAvailable(),
  fn: async () => {
    const thread = await startThread(CREDENTIAL_THREAD, { vault: "", searchIndex: "" });
    try {
      // A name nothing is kept under: the worker reads Credential Manager and changes nothing.
      const name = `Notorious/test/${crypto.randomUUID().replaceAll("-", "")}`;
      try {
        const reply = await thread.channel.call({ type: "credential.read", target: name }, []);
        assertEquals(reply["value"], { secret: null });
      } catch (error) {
        // On Linux the fenced worker may run `secret-tool` only where it is installed; where it
        // is not, the worker was accepted and says so in its fixed words, which is the honest
        // answer.
        const missingProgram = Deno.build.os === "linux" && error instanceof ProtocolError &&
          error.message === CREDENTIALS_UNAVAILABLE;
        if (!missingProgram) throw error;
      }
    } finally {
      thread.channel.close();
    }
  },
});

/**
 * Whether the person running the tests asked for the one that writes to Credential Manager, and
 * the run holds the worker's libraries.
 */
function optedIn(): boolean {
  const variable = "NOTORIOUS_CREDENTIAL_TEST";
  if (Deno.permissions.querySync({ name: "env", variable }).state !== "granted") return false;
  return Deno.env.get(variable) === "1" && credentialsAvailable();
}

Deno.test({
  name:
    "credential thread: end to end, the real core moves the interim file's keys into Credential Manager",
  // It writes one credential of a fresh model id and deletes it, so it runs only when asked.
  ignore: !optedIn(),
  fn: async () => {
    const appFolder = await Deno.makeTempDir({ prefix: "notorious-credentials-" });
    const model = newId();
    const key = `sk-end-to-end-${crypto.randomUUID()}`;
    const target = `Notorious/model/${model}`;
    const calls = present(loadCredentialCalls(), "Credential Manager's calls");
    await Deno.writeTextFile(join(appFolder, KEY_FILE), JSON.stringify({ [model]: key }));
    const host = await CoreHost.start({
      appFolder,
      person: "Sam",
      home: appFolder,
      build: "build-1",
      agentPort: 0,
    });
    try {
      await eventually(
        () => Deno.stat(join(appFolder, KEY_FILE)).then(() => false, () => true),
        "the interim file to be removed",
      );
      assertEquals(calls.read(target), key, "the key is in Credential Manager");
      const reply = recordOf(
        await host.receive({ type: "request", id: 1, method: "app.state", params: {} }),
      );
      assertEquals(recordOf(reply["value"])["keyStore"], "credentialManager");
    } finally {
      calls.remove(target);
      await host.close();
      await removeWithRetry(appFolder).catch((error) => {
        // Windows can hold a file the core worker just let go of a moment longer.
        if (!(error instanceof Deno.errors.Busy)) throw error;
      });
    }
    assertEquals(calls.read(target), null, "nothing is left behind");
  },
});
