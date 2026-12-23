/**
 * @module
 * The app's and the vault's events reach the store only through their shared models: data
 * that fits is handed over as read, and data that does not, from a broken core or a hostile
 * one, is dropped without reaching the store, throwing or touching Object.prototype.
 */
import { onPreviewChanged } from "../src/previewEvents.ts";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { APP_SNAPSHOT, CORE_EVENTS } from "@notorious/protocol";
import { check, is } from "@notorious/validation";
import { errorDefinition, isNotoriousError } from "@notorious/validation/errors";
import { appTranslator, showLanguage, translate } from "../src/language.ts";
import { ENGLISH } from "../src/messages/english.ts";
import { MAX_NOTICE } from "../src/navigation.ts";
import type { PageEvent } from "../src/bridge.ts";
import {
  type AppEventStore,
  forgetReportedSnapshot,
  onAppEvent,
  onVaultEvent,
  type TopicRefresher,
  type VaultEventStore,
} from "../src/pageEvents.ts";
import { settle } from "./fakeCore.ts";
import { pageWire } from "../src/pageWatchPart.ts";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";

const PAGE = { documentElement: { lang: "", dir: "" } };
const VAULT = "01JB8Q00000000000000000VAT";
const BOARD = "01JB8Q00000000000000000BEN";
const TIME = "2026-10-07T01:00:00.000Z";
const ENTRY = {
  id: "1@123456",
  kind: "board",
  name: "Budget",
  parent: null,
  index: 0,
  documentId: BOARD,
};
const SUMMARY = { blocks: 3, notes: 1, editedAt: TIME, tiles: [] };
const HEALTH = { saveProblem: null, diskFull: false, skipped: [], reach: "ok" };
const WAITING = { id: "agent-1", name: "Research agent", status: "waiting" };

/**
 * An app snapshot as the core sends one with no vault open.
 */
function appSnapshot(extraPreferences: Record<string, unknown> = {}): Record<string, unknown> {
  // No vault, so no tree, summaries or deleted boards; the vault's health is still sent.
  return {
    vault: null,
    entries: [],
    recent: [],
    defaultLocation: "C:\\Users\\Sam\\Documents",
    person: "Sam",
    summaries: {},
    removed: [],
    agentEndpoint: null,
    folderDialog: true,
    approvals: [],
    preferences: {
      launch: "last",
      theme: "system",
      close: "tray",
      singleKeys: "on",
      exchangeRates: "off",
      minimap: "shown",
      navigation: "auto",
      wheel: "pans",
      cursors: "shown",
      bringing: "follow",
      toolbar: "always",
      alignment: "on",
      grid: "dots",
      spelling: "on",
      proximity: "off",
      smartDrawing: "off",
      contrast: "off",
      precise: "off",
      linkPreviews: "off",
      updates: "on",
      language: "auto",
      motion: "system",
      ...extraPreferences,
    },
    // The build, and nothing waiting: no crash, update, lost vault or close question.
    version: "0.10.0",
    opening: null,
    health: HEALTH,
    crash: null,
    working: [],
    whatsNew: null,
    update: { state: "none" },
    lostVault: null,
    closeAsked: false,
  };
}

/**
 * The data of a `vault.snapshot` event.
 */
const VAULT_DATA = {
  vault: VAULT,
  entries: [ENTRY],
  summaries: { [BOARD]: SUMMARY },
  removed: [],
  working: [BOARD],
  health: HEALTH,
};

/**
 * Every event name the two handlers act on, with data that fits.
 */
const GOOD: ReadonlyArray<readonly [string, unknown]> = [
  ["app.snapshot", appSnapshot()],
  ["agent.approvals", { approvals: [WAITING] }],
  ["export.progress", { written: 25, total: 40 }],
  ["folder.waiting", { waiting: true }],
  ["vault.snapshot", VAULT_DATA],
  ["vault.tree", { entries: [ENTRY] }],
  ["vault.removed", { removed: [] }],
  ["boards.working", { boards: [BOARD] }],
  ["vault.health", { health: HEALTH }],
  ["vault.summary", { board: BOARD, summary: SUMMARY }],
];

/**
 * A store that records each call by its name and what it was given.
 */
function recordingStore(
  app: AppEventStore["app"] = null,
  failure: AppEventStore["failure"] = null,
): { store: AppEventStore & VaultEventStore; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const record = (name: string) => (...values: unknown[]) => void calls.push([name, ...values]);
  const store: AppEventStore & VaultEventStore = {
    app,
    failure,
    fail: record("fail"),
    setApp: record("setApp"),
    setApprovals: record("setApprovals"),
    setExportProgress: record("setExportProgress"),
    setFolderWaiting: record("setFolderWaiting"),
    setVault: record("setVault"),
    setEntries: record("setEntries"),
    setRemoved: record("setRemoved"),
    setWorking: record("setWorking"),
    setHealth: record("setHealth"),
    setSummary: record("setSummary"),
  };
  return { store, calls };
}

/**
 * A refresher that records each topic asked for, and refuses when `refusal` is given.
 */
function recordingRefresher(refusal?: string): TopicRefresher & { topics: string[] } {
  const topics: string[] = [];
  return {
    topics,
    refresh: (topic) => {
      topics.push(topic);
      return refusal === undefined ? Promise.resolve() : Promise.reject(new Error(refusal));
    },
  };
}

/**
 * Hands one event to the handler of its topic, and answers what reached the store.
 */
function heard(name: string, data: unknown): unknown[][] {
  const { store, calls } = recordingStore();
  const event: PageEvent = { topic: name.startsWith("vault") ? "vault/x" : "app", name, data };
  // A snapshot off its model is reported to the watchdog; here that goes nowhere.
  onAppEvent(recordingRefresher(), event, store, () => {}, () => {});
  onVaultEvent(event, store);
  return calls;
}

Deno.test("page events: each event's data that fits reaches the store as read", () => {
  assertEquals(heard("app.snapshot", appSnapshot()), [["setApp", appSnapshot()]]);
  assertEquals(heard("agent.approvals", { approvals: [WAITING] }), [["setApprovals", [WAITING]]]);
  assertEquals(heard("export.progress", { written: 25, total: 40 }), [
    ["setExportProgress", { written: 25, total: 40 }],
  ]);
  assertEquals(heard("folder.waiting", { waiting: true }), [["setFolderWaiting", true]]);
  assertEquals(heard("folder.waiting", { waiting: false }), [["setFolderWaiting", false]]);
  assertEquals(heard("vault.snapshot", VAULT_DATA), [["setVault", VAULT_DATA]]);
  assertEquals(heard("vault.tree", { entries: [ENTRY] }), [["setEntries", [ENTRY]]]);
  assertEquals(heard("vault.removed", { removed: [] }), [["setRemoved", []]]);
  assertEquals(heard("boards.working", { boards: [BOARD] }), [["setWorking", [BOARD]]]);
  assertEquals(heard("vault.health", { health: HEALTH }), [["setHealth", HEALTH]]);
  assertEquals(heard("vault.summary", { board: BOARD, summary: SUMMARY }), [
    ["setSummary", BOARD, SUMMARY],
  ]);
});

Deno.test("page events: the data each handler takes is what the Core API's event table names", () => {
  for (const [name, data] of GOOD) {
    const kind = CORE_EVENTS.get(name);
    assert(kind !== undefined, name);
    assert(is(kind.data, data), name);
    assertEquals(
      kind.topic,
      name.startsWith("vault") || name === "boards.working" ? "vault" : "app",
    );
  }
});

Deno.test("page events: each name reaches exactly one store call, from one handler", () => {
  for (const [name, data] of GOOD) assertEquals(heard(name, data).length, 1, name);
});

Deno.test("page events: app.changed asks for the app's state again, and a refusal is shown", async () => {
  const { store, calls } = recordingStore();
  const refused: unknown[] = [];
  const refuse = (error: unknown) => void refused.push(error);
  const refresher = recordingRefresher();
  onAppEvent(refresher, { topic: "app", name: "app.changed", data: {} }, store, refuse);
  assertEquals(refresher.topics, ["app"]);
  const refusing = recordingRefresher("The core stopped");
  onAppEvent(refusing, { topic: "app", name: "app.changed", data: {} }, store, refuse);
  await settle();
  assertEquals(calls, [], "nothing reaches the store");
  assertEquals(refused.length, 1);
  const refusal = refused[0];
  assert(refusal instanceof Error && refusal.message === "The core stopped");
});

Deno.test("page events: a refused app.changed read is the window's notice, never the failure screen (#1191)", async () => {
  useNavStore.getState().setNotice(null);
  useAppStore.setState({ failure: null });
  onAppEvent(recordingRefresher("The core stopped"), {
    topic: "app",
    name: "app.changed",
    data: {},
  });
  await settle();
  assertEquals(useNavStore.getState().notice, "The core stopped");
  assertEquals(useAppStore.getState().failure, null, "the screen stays");
  useNavStore.getState().setNotice(null);
});

Deno.test("page events: progress past its total, or not whole, is dropped", () => {
  assertEquals(heard("export.progress", { written: 41, total: 40 }), []);
  assertEquals(heard("export.progress", { written: 0, total: 0 }).length, 1, "an empty export");
  assertEquals(heard("export.progress", { written: 1.5, total: 2 }), []);
  assertEquals(heard("export.progress", { written: -1, total: 2 }), []);
  assertEquals(heard("export.progress", { written: 1 }), []);
});

Deno.test("page events: hostile: a folder.waiting that does not fit is dropped, so the words are never a guess", () => {
  for (
    const bad of [
      {},
      { waiting: "true" },
      { waiting: 1 },
      { waiting: null },
      { waiting: ["true"] },
      { waiting: true, folder: "C:\\Secret" },
      "waiting",
      null,
    ]
  ) {
    assertEquals(heard("folder.waiting", bad), [], JSON.stringify(bad));
  }
});

Deno.test("page events: data a field off its model is dropped", () => {
  assertEquals(heard("vault.tree", { entries: [{ ...ENTRY, kind: "folder" }] }), []);
  assertEquals(heard("vault.tree", { entries: ENTRY }), []);
  assertEquals(heard("boards.working", { boards: ["not a board"] }), []);
  assertEquals(heard("vault.health", { health: { ...HEALTH, reach: "maybe" } }), []);
  assertEquals(heard("vault.summary", { board: "x", summary: SUMMARY }), []);
  assertEquals(heard("agent.approvals", { approvals: [{ ...WAITING, status: "let in" }] }), []);
  assertEquals(heard("vault.snapshot", { ...VAULT_DATA, health: null }), []);
});

Deno.test("page events: an app snapshot off its model never reaches the store as the app's state", () => {
  for (const data of [{ ...appSnapshot(), person: 7 }, { ...appSnapshot(), health: null }]) {
    const calls = heard("app.snapshot", data);
    assertEquals(calls.map((call) => call[0]), ["fail"]);
  }
});

/**
 * Hands each of `data` to the app's handler as an app snapshot, one after another, and answers
 * what the window did about them.
 */
function snapshotsHeard(
  data: readonly unknown[],
  app: AppEventStore["app"] = null,
  failure: AppEventStore["failure"] = null,
) {
  forgetReportedSnapshot();
  const { store, calls } = recordingStore(app, failure);
  const refused: unknown[] = [];
  const reported: unknown[] = [];
  for (const one of data) {
    onAppEvent(
      recordingRefresher(),
      { topic: "app", name: "app.snapshot", data: one },
      store,
      (error) => void refused.push(error),
      (error) => void reported.push(error),
    );
  }
  return { calls, refused, reported };
}

/**
 * A snapshot the page of this build cannot read: the core is of another build and sends a setting
 * this page has no model for.
 */
function otherBuildSnapshot(): Record<string, unknown> {
  return appSnapshot({ railSize: "wide" });
}

Deno.test("page events: fault injection: a core of another build takes the window, with the page named and a technical fact, never the launch screen for good", () => {
  // The shape that held a preview on the launch screen: the core was started before a branch
  // removed the sidebar setting, and the page was built after it (here the other way round: the
  // core is newer and sends a setting this page has no model for).
  const { calls, refused, reported } = snapshotsHeard([otherBuildSnapshot()]);
  assertEquals(calls, [["fail", "The core's state does not fit what this page reads", "page"]]);
  assertEquals(refused, [], "no notice: there is no screen for it to sit over");
  assertEquals(reported.length, 1, "handed to the watchdog");
  const problem = reported[0];
  assert(isNotoriousError(problem) && problem.name === "FormatError");
  assertEquals(problem.code, "page.snapshot-unreadable");
  // The part and the severity are the registry's, not set by hand at the call site.
  const definition = errorDefinition("page.snapshot-unreadable");
  assertEquals(problem.part, definition.part);
  assertEquals(definition.part, "page");
  assertEquals(definition.severity, "fatal");
  assert(!/[.!?]\s*(Your|Nothing|Reload)/.test(problem.message), "no sentence for the person");
});

Deno.test("page events: a snapshot that stays unreadable is reported once, not on every event", () => {
  const bad = otherBuildSnapshot();
  const { reported } = snapshotsHeard([bad, bad, bad]);
  assertEquals(reported.length, 1, "one entry in the crash log");
  const showing = snapshotsHeard([bad, bad, bad, bad], shownApp());
  assertEquals(showing.reported.length, 1);
  assertEquals(showing.refused.length, 1, "one notice, so it is never reset under the person");
});

Deno.test("page events: a core that alternates readable and unreadable snapshots is reported once, so the watchdog never reaches its escalation", () => {
  const bad = otherBuildSnapshot();
  const good = appSnapshot();
  const { calls, reported } = snapshotsHeard([bad, good, bad, good, bad]);
  assertEquals(reported.length, 1);
  assertEquals(calls.map((call) => call[0]), ["fail", "setApp", "fail", "setApp", "fail"]);
});

Deno.test("page events: an unreadable snapshot never overwrites the screen of a core that cannot be reached", () => {
  const { calls, reported } = snapshotsHeard([otherBuildSnapshot()], null, "The core stopped");
  assertEquals(calls, [], "the core's own reason stays");
  assertEquals(reported.length, 1, "it is still told to the log");
  useAppStore.setState({ app: null, failure: null, failurePart: "core" });
  forgetReportedSnapshot();
  useAppStore.getState().fail("The core stopped");
  onAppEvent(
    recordingRefresher(),
    { topic: "app", name: "app.snapshot", data: otherBuildSnapshot() },
    useAppStore.getState(),
    () => {},
    () => {},
  );
  assertEquals(useAppStore.getState().failure, "The core stopped");
  assertEquals(useAppStore.getState().failurePart, "core");
  useAppStore.setState({ app: null, failure: null, failurePart: "core" });
});

Deno.test("page events: the crash screen for an unreadable snapshot stays until Reload, even when a later snapshot reads", () => {
  useAppStore.setState({ app: null, failure: null, failurePart: "core" });
  forgetReportedSnapshot();
  const events = (data: unknown) =>
    onAppEvent(
      recordingRefresher(),
      { topic: "app", name: "app.snapshot", data },
      useAppStore.getState(),
      () => {},
      () => {},
    );
  events(otherBuildSnapshot());
  assertEquals(useAppStore.getState().failurePart, "page");
  assert(useAppStore.getState().failure !== null);
  assertEquals(useAppStore.getState().app, null);
  events(appSnapshot());
  assert(useAppStore.getState().failure !== null, "the person presses Reload");
  assertEquals(useAppStore.getState().failurePart, "page");
  useAppStore.setState({ app: null, failure: null, failurePart: "core" });
});

Deno.test("page events: with no reporter given, an unreadable snapshot reaches the page's own error capture as a typed error, and the host receives what the wire says", () => {
  forgetReportedSnapshot();
  const heardErrors: unknown[] = [];
  const listener = (event: Event) => {
    event.preventDefault();
    if (event instanceof ErrorEvent) heardErrors.push(event.error);
  };
  globalThis.addEventListener("error", listener);
  try {
    onAppEvent(
      recordingRefresher(),
      { topic: "app", name: "app.snapshot", data: otherBuildSnapshot() },
      recordingStore().store,
      () => {},
    );
  } finally {
    globalThis.removeEventListener("error", listener);
  }
  assertEquals(heardErrors.length, 1);
  const problem = heardErrors[0];
  assert(isNotoriousError(problem));
  assertEquals(problem.code, "page.snapshot-unreadable");
  // The page's capture reports whatever it catches as `page.unhandled`, the one code a host
  // accepts for it: the host and the crash log get the class and the plain message, and the page's
  // code names the cause for the page and for the log message.
  const wire = pageWire("page.unhandled", problem);
  assertEquals(Reflect.get(wire, "code"), "page.unhandled");
  assertEquals(Reflect.get(wire, "name"), "FormatError");
  assertEquals(Reflect.get(wire, "part"), "page");
  assertEquals(Reflect.get(wire, "message"), "The core's state does not fit what this page reads");
  forgetReportedSnapshot();
});

/**
 * An app as the store holds one once a snapshot was read, for a window that is already showing it.
 */
function shownApp(): NonNullable<AppEventStore["app"]> {
  const read = check(APP_SNAPSHOT, appSnapshot());
  assert(read.ok);
  useAppStore.getState().setApp(read.value);
  const shown = useAppStore.getState().app;
  useAppStore.setState({ app: null });
  assert(shown !== null);
  return shown;
}

Deno.test("page events: an unreadable refresh while the app shows keeps the screen and says so as one notice", () => {
  const { calls, refused, reported } = snapshotsHeard([otherBuildSnapshot()], shownApp());
  assertEquals(calls, [], "neither the failure screen nor a changed state");
  assertEquals(refused.length, 1);
  assert(
    isNotoriousError(refused[0]) && refused[0].message === translate("app.snapshotStale"),
  );
  assertEquals(reported.length, 1);
});

Deno.test("page events: the notice for a window that shows the app is true and short, in English and in both pseudo-languages", async () => {
  const id = "app.snapshotStale";
  const english = ENGLISH[id];
  assert(english.includes("last state it could read"), english);
  assert(english.includes("Your work is safe"), english);
  assert(english.includes("Reload"), english);
  assert(!english.includes("cannot show your work"), "that is for a window with nothing to show");
  assert([...english].length <= MAX_NOTICE, english);
  for (const code of ["en-XA", "ar-XB"]) {
    await showLanguage(code, appTranslator, PAGE);
    try {
      const said = translate(id);
      assertNotEquals(said, english, `${code} is not English`);
      assert([...said].length <= MAX_NOTICE, `${code}: ${[...said].length} characters`);
    } finally {
      await showLanguage("en", appTranslator, PAGE);
    }
  }
});

Deno.test("page events: names the handlers do not know are ignored", () => {
  for (const name of ["app.build", "board.patch", "vault", "", "VAULT.TREE", "vault.tree "]) {
    assertEquals(heard(name, { entries: [ENTRY] }), [], name);
  }
});

Deno.test("page events: hostile: no value of any type reaches the store or throws", async () => {
  await expectPrototypeUntouched(() => {
    for (const [name] of GOOD) {
      for (const value of [...VALUE_EDGES, ...TEXT_EDGES]) {
        // The app's snapshot is the one that is never dropped quietly: it takes the window.
        const expected = name === "app.snapshot" ? ["fail"] : [];
        assertEquals(
          heard(name, value).map((call) => call[0]),
          expected,
          `${name} ${typeof value}`,
        );
      }
    }
  });
});

Deno.test("page events: hostile: prototype words as names, fields and keys change nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(heard(word, { entries: [ENTRY] }), [], word);
      // A smuggled own field is not part of the model, so the data is refused whole.
      const smuggled = JSON.parse(`{"entries": [], "${word}": {"polluted": true}}`);
      assertEquals(heard("vault.tree", smuggled), [], word);
      const summaries = JSON.parse(`{"${word}": ${JSON.stringify(SUMMARY)}}`);
      assertEquals(heard("vault.snapshot", { ...VAULT_DATA, summaries }), [], word);
    }
  });
  assert(!("polluted" in {}));
});

Deno.test("page events: a vault tree at its limit is read quickly", () => {
  const entries = Array.from({ length: 20_000 }, (_, index) => ({
    ...ENTRY,
    id: `${index + 1}@123456`,
    index,
  }));
  const start = performance.now();
  const calls = heard("vault.tree", { entries });
  assertEquals(calls.length, 1);
  assertFasterThan(performance.now() - start, 1_000, "reading 20,000 entries took over a second");
});

Deno.test("page events: a vault.preview event tells the cards of the board, and a malformed one tells none (#160)", () => {
  const heardBoards: string[] = [];
  const stop = onPreviewChanged((board) => heardBoards.push(board));
  try {
    heard("vault.preview", { board: BOARD });
    heard("vault.preview", { board: 7 });
    heard("vault.preview", {});
    heard("vault.preview", { board: BOARD, extra: true });
    heard("vault.preview", JSON.parse(`{"board": "${BOARD}", "__proto__": {"polluted": true}}`));
  } finally {
    stop();
  }
  assertEquals(heardBoards, [BOARD]);
  assert(!("polluted" in {}));
});
