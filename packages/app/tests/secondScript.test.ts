/**
 * @module
 * The page's second script (ADR-0167): the loader that fetches, checks and runs it, its port to
 * the page, and the host the editors reach CodeMirror through. The cases that matter are the
 * hostile ones: text that was tampered with or never came, a script delivered twice, a load
 * asked for before anything can answer, a hash that does not match. Each must refuse by saying
 * why, leave the page working, and be tried again on the next call.
 */
import {
  assert,
  assertEquals,
  assertFalse,
  assertInstanceOf,
  assertRejects,
  assertStrictEquals,
} from "@std/assert";
import {
  FormatError,
  IOError,
  isExpected,
  LimitExceededError,
  NotFoundError,
  NotSupportedError,
  UnauthorizedError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import * as state from "@codemirror/state";
import { PAGE_SECOND_SCRIPT_BINDING, PAGE_SECOND_SCRIPT_META } from "@notorious/protocol";
import {
  type CodemirrorHost,
  codemirrorLoaded,
  codemirrorNow,
  type CodemirrorSource,
  CodemirrorUnavailable,
  loadCodemirror,
} from "../src/codemirror/host.ts";
import { codemirrorSource } from "../src/codemirror/source.ts";
import {
  expectedSecondHash,
  globalHandoffSlot,
  pagePort,
  type PortDocument,
  runInlineScript,
  sha256Base64,
} from "../src/codemirror/scriptedPort.ts";
import {
  type Handoff,
  HANDOFF_KEY,
  type HandoffSlot,
  isCodemirrorHost,
  loadSecondScript,
  MAX_SECOND_SCRIPT_LENGTH,
  readHost,
  scriptedCodemirror,
  SECOND_SCRIPT_REFUSALS,
  type SecondScriptPort,
} from "../src/codemirror/secondScriptLoader.ts";

/**
 * Editor parts that look like the real ones to the loader's shape check.
 */
const PARTS = { hiddenCharacterMarkers: () => [], noteSuggestions: () => [] };

/**
 * A host that looks like CodeMirror's libraries and the editor parts to the loader's shape check.
 */
const HOST = { view: { EditorView: class {} }, commands: { history: () => [] }, parts: PARTS };

/**
 * A slot held in a variable, with a log of what happened to it.
 */
function memorySlot(): HandoffSlot & { readonly log: string[]; current(): Handoff | undefined } {
  let held: Handoff | undefined;
  const log: string[] = [];
  return {
    log,
    current: () => held,
    open: (handoff) => {
      log.push("open");
      held = handoff;
    },
    read: () => held,
    close: () => {
      log.push("close");
      held = undefined;
    },
  };
}

/**
 * What a test changes about the port.
 */
interface PortOptions {
  readonly text?: unknown;
  readonly expected?: string | undefined;
  readonly actual?: string | undefined;
  /**
   * What running the script does: the default hands the libraries over once.
   */
  readonly onRun?: (slot: ReturnType<typeof memorySlot>) => void | Promise<void>;
}

/**
 * A port whose pieces are fakes, counting its requests and runs.
 */
function fakePort(options: PortOptions = {}) {
  const slot = memorySlot();
  const counts = { requests: 0, runs: 0 };
  const expected = "expected" in options ? options.expected : "A".repeat(43) + "=";
  const port: SecondScriptPort = {
    request: () => {
      counts.requests++;
      return Promise.resolve("text" in options ? options.text : "script text");
    },
    expectedHash: () => expected,
    hash: () => Promise.resolve("actual" in options ? options.actual : expected),
    run: async () => {
      counts.runs++;
      if (options.onRun !== undefined) await options.onRun(slot);
      else {
        const held = slot.current();
        if (held !== undefined && held.result === undefined) held.result = HOST;
      }
    },
    state,
    slot,
  };
  return { port, slot, counts };
}

Deno.test("second script: it is requested, hashed, run with the state package, and handed back", async () => {
  const { port, slot, counts } = fakePort();
  const host = await loadSecondScript(port);
  assertStrictEquals(host.view, HOST.view);
  assertStrictEquals(host.commands, HOST.commands);
  assertEquals(counts, { requests: 1, runs: 1 });
  assertEquals(slot.log, ["open", "close"], "the slot is open only around the run");
});

Deno.test("second script: the script is given the one state package the first script uses", async () => {
  let given: unknown;
  const { port } = fakePort({
    onRun: (slot) => {
      given = slot.current()?.state;
      const held = slot.current();
      if (held !== undefined) held.result = HOST;
    },
  });
  await loadSecondScript(port);
  assertStrictEquals(given, state);
});

Deno.test("second script: a page that names no second script refuses before asking the core", async () => {
  const { port, counts } = fakePort({ expected: undefined });
  await assertRejects(() => loadSecondScript(port), Error, "names no second script");
  assertEquals(counts, { requests: 0, runs: 0 });
});

Deno.test("second script: text that is missing, empty or not text is refused and never run", async () => {
  for (const text of [undefined, null, "", 0, 1, {}, [], ["a"], () => "x", Symbol("x"), 12n]) {
    const { port, counts } = fakePort({ text });
    await assertRejects(() => loadSecondScript(port), Error, "sent no second script");
    assertEquals(counts.runs, 0, String(typeof text));
  }
});

Deno.test("second script: a request the core fails reads as that failure, and nothing runs", async () => {
  const { port, counts } = fakePort();
  const failing: SecondScriptPort = {
    ...port,
    request: () => Promise.reject(new Error("the core is not ready")),
  };
  await assertRejects(() => loadSecondScript(failing), Error, "the core is not ready");
  assertEquals(counts.runs, 0);
});

Deno.test("second script: text larger than the limit is refused without being hashed", async () => {
  let hashed = false;
  const { port, counts } = fakePort({ text: "x".repeat(MAX_SECOND_SCRIPT_LENGTH + 1) });
  const guarded: SecondScriptPort = {
    ...port,
    hash: () => {
      hashed = true;
      return Promise.resolve(undefined);
    },
  };
  await assertRejects(() => loadSecondScript(guarded), Error, "too large");
  assertFalse(hashed);
  assertEquals(counts.runs, 0);
});

Deno.test("second script: tampered text, whose hash is not the one the page names, is refused unrun", async () => {
  const { port, counts, slot } = fakePort({ actual: "B".repeat(43) + "=" });
  await assertRejects(() => loadSecondScript(port), Error, "does not match the hash");
  assertEquals(counts.runs, 0, "nothing ran");
  assertEquals(slot.log, [], "the slot was never opened");
});

Deno.test("second script: a page that cannot hash leaves the browser's own policy check to decide", async () => {
  const { port, counts } = fakePort({ actual: undefined });
  const host = await loadSecondScript(port);
  assertStrictEquals(host.view, HOST.view);
  assertEquals(counts.runs, 1);
});

Deno.test("second script: a run the policy refused rejects, and the slot is closed", async () => {
  const { port, slot } = fakePort({
    onRun: () => Promise.reject(new Error("the page's policy refused the second script")),
  });
  await assertRejects(() => loadSecondScript(port), Error, "policy refused");
  assertEquals(slot.log, ["open", "close"]);
  assertEquals(slot.current(), undefined);
});

Deno.test("second script: a script that ran but handed back nothing, or the wrong thing, is refused", async () => {
  const wrong: unknown[] = [
    undefined,
    null,
    1,
    "view",
    {},
    { view: {}, commands: {} },
    { view: { EditorView: 1 }, commands: { history: () => 1 } },
    { view: { EditorView: class {} }, commands: { history: "no" } },
    { view: null, commands: null },
    // The libraries without the editor parts, as a script built before the parts moved.
    { view: { EditorView: class {} }, commands: { history: () => [] } },
    { ...HOST, parts: null },
    { ...HOST, parts: { hiddenCharacterMarkers: () => [] } },
    { ...HOST, parts: { ...PARTS, noteSuggestions: "no" } },
  ];
  for (const result of wrong) {
    const { port, slot } = fakePort({
      onRun: (held) => {
        const handoff = held.current();
        if (handoff !== undefined) handoff.result = result;
      },
    });
    await assertRejects(() => loadSecondScript(port), Error, "second script handed back");
    assertEquals(slot.log, ["open", "close"]);
  }
});

Deno.test("second script: delivered twice, the second run changes nothing the first handed over", async () => {
  const second = { view: { EditorView: class {} }, commands: { history: () => [] }, parts: PARTS };
  const { port } = fakePort({
    onRun: (slot) => {
      // The same text runs twice in one go, as a core that delivered it twice would make happen;
      // the script hands over only while the result is unset.
      for (const result of [HOST, second]) {
        const held = slot.current();
        if (held !== undefined && held.result === undefined) held.result = result;
      }
    },
  });
  const host = await loadSecondScript(port);
  assertStrictEquals(host.view, HOST.view, "the first hand-over stands");
});

Deno.test("second script: a run after the slot closed finds no slot to hand anything to", async () => {
  const { port, slot } = fakePort();
  await loadSecondScript(port);
  assertEquals(slot.read(), undefined, "a later delivery finds the slot closed");
});

Deno.test("second script: a hostile result whose properties throw is refused as an Error", async () => {
  const trap = new Proxy({}, {
    get: () => {
      throw new Error("trap");
    },
  });
  const { port, slot } = fakePort({
    onRun: (held) => {
      const handoff = held.current();
      if (handoff !== undefined) handoff.result = trap;
    },
  });
  await assertRejects(() => loadSecondScript(port), Error, "trap");
  assertEquals(slot.log, ["open", "close"]);
});

Deno.test("host shape: isCodemirrorHost and readHost accept only the libraries", () => {
  assert(isCodemirrorHost(HOST));
  assertEquals(Object.isFrozen(readHost(HOST)), true);
  for (const value of [undefined, null, 0, "", true, [], {}, ...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertFalse(isCodemirrorHost(value), String(value));
  }
});

Deno.test("scripted source: nothing is loaded until the first call, and calls share one load", async () => {
  const { port, counts } = fakePort();
  const source = scriptedCodemirror(port);
  assertEquals(source.loaded(), undefined);
  assertEquals(counts.requests, 0, "creating the source asks for nothing");
  const [first, second] = await Promise.all([source.load(), source.load()]);
  assertStrictEquals(first, second);
  assertEquals(counts, { requests: 1, runs: 1 }, "two callers, one request");
  assertStrictEquals(source.loaded(), first);
  assertStrictEquals(await source.load(), first);
  assertEquals(counts.requests, 1, "a loaded source asks again for nothing");
});

Deno.test("scripted source: a refused load is forgotten and tried again by the next call", async () => {
  let refuse = true;
  const { port, counts } = fakePort();
  const flaky: SecondScriptPort = {
    ...port,
    request: () => {
      counts.requests++;
      return refuse ? Promise.reject(new Error("the core is not ready")) : Promise.resolve("text");
    },
  };
  const source = scriptedCodemirror(flaky);
  await assertRejects(() => source.load(), Error, "not ready");
  assertEquals(source.loaded(), undefined);
  refuse = false;
  const host = await source.load();
  assertStrictEquals(host.view, HOST.view);
  assertEquals(counts.requests, 2);
});

Deno.test("scripted source: a thrown value that is not an Error becomes one", async () => {
  const { port } = fakePort();
  const odd: SecondScriptPort = { ...port, request: () => Promise.reject("no") };
  const error = await assertRejects(() => scriptedCodemirror(odd).load(), UnexpectedError);
  assertEquals(error.message, "no");
  assertEquals(error.part, "page");
  // A standard error is handed on as it is.
  const refused = new FormatError({ message: "refused" });
  const typed: SecondScriptPort = { ...port, request: () => Promise.reject(refused) };
  assertStrictEquals(await scriptedCodemirror(typed).load().catch((thrown) => thrown), refused);
});

Deno.test("second script: each refusal is one of the refusals the page has an answer for", async () => {
  const { port } = fakePort();
  const refusals: SecondScriptPort[] = [
    { ...port, expectedHash: () => undefined },
    { ...port, request: () => Promise.resolve("") },
    { ...port, request: () => Promise.resolve("x".repeat(MAX_SECOND_SCRIPT_LENGTH + 1)) },
    { ...port, hash: () => Promise.resolve("another hash") },
  ];
  for (const refusal of refusals) {
    const error = await assertRejects(() => loadSecondScript(refusal));
    assert(isExpected(error, SECOND_SCRIPT_REFUSALS), String(error));
  }
  assertInstanceOf(
    await loadSecondScript(refusals[0] ?? port).catch((error) => error),
    NotFoundError,
  );
  assertInstanceOf(
    await loadSecondScript(refusals[2] ?? port).catch((error) => error),
    LimitExceededError,
  );
  assertInstanceOf(
    await loadSecondScript(refusals[3] ?? port).catch((error) => error),
    FormatError,
  );
});

Deno.test("port: a binding that fails is an IOError with its failure as the cause", async () => {
  const failure = new RangeError("the shell failed");
  const scope = { bindings: { [PAGE_SECOND_SCRIPT_BINDING]: () => Promise.reject(failure) } };
  const { document } = fakeDocument({});
  const refused = await assertRejects(() => pagePort(scope, document, state).request(), IOError);
  assertStrictEquals(refused.cause, failure);
  const outside = await pagePort({}, document, state).request().catch((error) => error);
  assertInstanceOf(outside, NotSupportedError);
});

Deno.test("scripted source: asked before the core can answer, it fails and later succeeds", async () => {
  let ready = false;
  const { port } = fakePort();
  const early: SecondScriptPort = {
    ...port,
    request: () =>
      ready
        ? Promise.resolve("text")
        : Promise.reject(new Error("the app does not offer the second script")),
  };
  const source = scriptedCodemirror(early);
  await assertRejects(() => source.load(), Error, "does not offer");
  ready = true;
  assertStrictEquals((await source.load()).view, HOST.view);
});

Deno.test("host: code that needs CodeMirror before it loaded is told so, and the load is shared", async () => {
  let loaded: CodemirrorHost | undefined;
  const source: CodemirrorSource = {
    loaded: () => loaded,
    load: () => {
      loaded = readHost(HOST);
      return Promise.resolve(loaded);
    },
  };
  assertEquals(codemirrorLoaded(source), undefined);
  let refusal: unknown;
  try {
    codemirrorNow(source);
  } catch (thrown) {
    refusal = thrown;
  }
  assert(refusal instanceof CodemirrorUnavailable);
  assertEquals(refusal.message, "the editor's libraries have not loaded yet");
  const host = await loadCodemirror(source);
  assertStrictEquals(codemirrorNow(source), host);
});

Deno.test("host: the direct source, used by tests and Storybook, has everything in hand", async () => {
  const now = codemirrorNow();
  assertStrictEquals(codemirrorLoaded(), now);
  assertStrictEquals(await codemirrorSource.load(), now);
  assertEquals(typeof now.view.EditorView, "function");
  assertEquals(typeof now.commands.history, "function");
  assertEquals(typeof now.parts.hiddenCharacterMarkers, "function");
  assertEquals(typeof now.parts.noteSuggestions, "function");
});

Deno.test("host shape: readHost keeps only the named editor parts, read once", () => {
  let reads = 0;
  const parts = {
    get hiddenCharacterMarkers() {
      reads += 1;
      return PARTS.hiddenCharacterMarkers;
    },
    noteSuggestions: PARTS.noteSuggestions,
    // A part the page does not know is left behind, whatever it is called.
    stray: () => "stray",
    ["__proto__"]: () => "prototype",
  };
  const host = readHost({ ...HOST, parts });
  assertEquals(Object.keys(host.parts).sort(), ["hiddenCharacterMarkers", "noteSuggestions"]);
  assert(Object.isFrozen(host.parts));
  assertStrictEquals(host.parts.noteSuggestions, PARTS.noteSuggestions);
  // Once by the shape check and once when kept; the frozen copy is not read through again.
  assertEquals(reads, 2);
  void host.parts.hiddenCharacterMarkers;
  assertEquals(reads, 2);
  assertFalse(Object.hasOwn(host.parts, "stray"));
  assertStrictEquals(Object.getPrototypeOf(host.parts), Object.prototype);
});

/**
 * A document that records what was added, run and listened for.
 */
function fakeDocument(options: {
  readonly meta?: string | null;
  readonly refuse?: boolean;
}) {
  const log: string[] = [];
  const listeners = new Set<() => void>();
  const document: PortDocument = {
    addScript: (text) => {
      log.push(`add:${text}`);
      // The browser reports a policy refusal as an event, queued after the script was added.
      if (options.refuse) setTimeout(() => listeners.forEach((listener) => listener()), 0);
      return { remove: () => log.push("remove") };
    },
    querySelector: (selectors) => {
      log.push(`query:${selectors}`);
      return options.meta === undefined || options.meta === null
        ? null
        : { getAttribute: (name) => name === "content" ? options.meta ?? null : null };
    },
    addEventListener: (_name, listener) => listeners.add(listener),
    removeEventListener: (_name, listener) => listeners.delete(listener),
  };
  return { document, log, listeners };
}

Deno.test("port: the expected hash is read from the page's head, and only a real hash counts", () => {
  const hash = "Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmE=";
  assertEquals(
    expectedSecondHash(fakeDocument({ meta: hash }).document),
    undefined,
    "wrong length",
  );
  const good = "A".repeat(43) + "=";
  const read = fakeDocument({ meta: good });
  assertEquals(expectedSecondHash(read.document), good);
  assertEquals(read.log, [`query:meta[name="${PAGE_SECOND_SCRIPT_META}"]`]);
  for (const meta of [null, "", "x", good + "x", "<script>", "A".repeat(44) + "=", ...TEXT_EDGES]) {
    assertEquals(expectedSecondHash(fakeDocument({ meta }).document), undefined, String(meta));
  }
});

Deno.test("port: hashing is SHA-256 in base64, and absent where the page cannot hash", async () => {
  // SHA-256 of "abc", base64.
  assertEquals(
    await sha256Base64("abc", globalThis),
    "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=",
  );
  for (const scope of [{}, { crypto: null }, { crypto: {} }, { crypto: { subtle: null } }]) {
    assertEquals(await sha256Base64("abc", scope), undefined);
  }
  const wrong = { crypto: { subtle: { digest: () => Promise.resolve("not bytes") } } };
  assertEquals(await sha256Base64("abc", wrong), undefined);
});

Deno.test("port: a script is added, left alone, and taken out again", async () => {
  const { document, log, listeners } = fakeDocument({});
  await runInlineScript("run()", document);
  assertEquals(log, ["add:run()", "remove"]);
  assertEquals(listeners.size, 0, "the listener for refusals is removed");
});

Deno.test("port: a script the policy refused rejects, and its element and listener go", async () => {
  const { document, log, listeners } = fakeDocument({ refuse: true });
  await assertRejects(
    () => runInlineScript("run()", document),
    UnauthorizedError,
    "policy refused",
  );
  assertEquals(log, ["add:run()", "remove"]);
  assertEquals(listeners.size, 0);
});

Deno.test("port: the slot lives on the scope under a registered symbol, and closes", () => {
  const scope = {};
  const slot = globalHandoffSlot(scope);
  assertEquals(slot.read(), undefined);
  const handoff: Handoff = { state };
  slot.open(handoff);
  assertStrictEquals(slot.read(), handoff);
  assertStrictEquals(Reflect.get(scope, HANDOFF_KEY), handoff);
  assertEquals(HANDOFF_KEY, Symbol.for("notorious.codemirror.handoff"));
  slot.close();
  assertEquals(slot.read(), undefined);
  assertEquals(Reflect.ownKeys(scope), []);
});

Deno.test("port: a slot holding something that is not a handoff reads as no slot", () => {
  const scope = {};
  const slot = globalHandoffSlot(scope);
  for (const planted of [1, "x", null, [], {}, () => 1]) {
    Reflect.set(scope, HANDOFF_KEY, planted);
    assertEquals(slot.read(), undefined, String(planted));
  }
});

Deno.test("port: the core's bound function supplies the text, found at each request", async () => {
  const { document } = fakeDocument({ meta: "A".repeat(43) + "=" });
  const scope: Record<string, unknown> = {};
  const port = pagePort(scope, document, state);
  await assertRejects(() => port.request(), Error, "does not offer the second script");
  // A binding that arrives after the port was made is still found.
  scope["bindings"] = { [PAGE_SECOND_SCRIPT_BINDING]: () => Promise.resolve("late text") };
  assertEquals(await port.request(), "late text");
  assertStrictEquals(port.state, state);
});

Deno.test("port: names the page inherits are never taken for the binding", async () => {
  const { document } = fakeDocument({});
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const scope = { bindings: Object.create(null, { [word]: { value: () => "x" } }) };
      const port = pagePort(scope, document, state);
      await assertRejects(() => port.request(), Error, "does not offer");
    }
  });
});

Deno.test("loader and port together: a tampered text never reaches the document", async () => {
  const good = "globalThis.second = 1;";
  const tampered = "globalThis.second = 2; steal();";
  const hashOfGood = await sha256Base64(good, globalThis);
  assert(hashOfGood !== undefined);
  const { document, log } = fakeDocument({ meta: hashOfGood });
  const scope = {
    crypto: globalThis.crypto,
    bindings: { [PAGE_SECOND_SCRIPT_BINDING]: () => Promise.resolve(tampered) },
  };
  await assertRejects(
    () => loadSecondScript(pagePort(scope, document, state)),
    Error,
    "does not match the hash",
  );
  assertFalse(log.some((entry) => entry.startsWith("add:")), "the tampered text was never added");
  Reflect.set(scope.bindings, PAGE_SECOND_SCRIPT_BINDING, () => Promise.resolve(good));
  await assertRejects(
    () => loadSecondScript(pagePort(scope, document, state)),
    Error,
    "handed back",
  );
  assert(log.includes(`add:${good}`), "the text that matches the hash is the one added");
});

Deno.test("second script: the shared packages go through the slot when the port has them", async () => {
  const shared = { react: { name: "react" } };
  let given: unknown;
  const { port } = fakePort({
    onRun: (slot) => {
      given = slot.current()?.shared;
      const held = slot.current();
      if (held !== undefined) held.result = HOST;
    },
  });
  await loadSecondScript({ ...port, shared });
  assertStrictEquals(given, shared);
  given = "unset";
  await loadSecondScript(port);
  assertEquals(given, undefined, "a port without them hands none over");
});

Deno.test("host shape: readHost keeps the screens only when every one is a function", () => {
  const screens = {
    CrashScreen: () => null,
    CrashDetails: () => null,
    CrashReports: () => null,
    RecoveryBanner: () => null,
    RegionCard: () => null,
    RecoveredNotice: () => null,
    startPageWatch: () => null,
    sessionKeptStore: () => null,
    extra: () => null,
  };
  const kept = readHost({ ...HOST, screens }).screens;
  assert(kept !== undefined);
  assertStrictEquals(kept.CrashScreen, screens.CrashScreen);
  assertStrictEquals(kept.CrashDetails, screens.CrashDetails);
  assertStrictEquals(kept.CrashReports, screens.CrashReports);
  assertStrictEquals(kept.RecoveryBanner, screens.RecoveryBanner);
  assertStrictEquals(kept.RegionCard, screens.RegionCard);
  assertStrictEquals(kept.RecoveredNotice, screens.RecoveredNotice);
  assertFalse("extra" in kept, "nothing else the script set comes along");
  assert(Object.isFrozen(kept));
  for (
    const odd of [
      undefined,
      null,
      {},
      { CrashScreen: () => null },
      { ...screens, CrashDetails: 1 },
      { ...screens, RegionCard: "a card" },
      { CrashScreen: () => null, CrashDetails: () => null },
    ]
  ) {
    assertEquals(readHost({ ...HOST, screens: odd }).screens, undefined, JSON.stringify(odd));
  }
  // The direct source, for tests and Storybook, holds the real ones.
  assert(codemirrorSource.loaded()?.screens !== undefined);
});
