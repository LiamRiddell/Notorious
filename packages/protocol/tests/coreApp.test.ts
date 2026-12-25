import { assert, assertEquals } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { check } from "@notorious/validation";
import { AGENT_ANSWER } from "../src/agentModel.ts";
import {
  ACTIVITY_LISTED,
  APP_SNAPSHOT,
  BOARD_REOPENED,
  BOARD_SUMMARY,
  CLOSE_CHECK,
  COMMAND_ANSWER,
  CORE_EVENTS,
  coreApiDocument,
  EXPORT_RESULT,
  FOLDER_CHOSEN,
  MAX_ENTRY_NAME,
  MAX_EXPORT_FILES,
  MAX_FOLDER_PATH,
  MAX_THREAD_SUMMARY_BOARDS,
  MAX_TILES,
  THREAD_DISCARDED,
  THREAD_STATE,
  THREAD_STATES,
  THREAD_SUMMARY,
  TREE_CHANGE,
  TREE_ENTRY,
  UPDATE_STATUS,
  VAULT_SNAPSHOT,
} from "../module.ts";

const VAULT = "01JB8Q00000000000000000VAT";
const BOARD = "01JB8Q00000000000000000BEN";

const ENTRY = {
  id: "1@123456",
  kind: "board",
  name: "Budget",
  parent: null,
  index: 0,
  documentId: BOARD,
};

const SUMMARY = {
  blocks: 3,
  notes: 1,
  editedAt: "2026-10-07T01:00:00.000Z",
  tiles: [{ x: 0, y: 0, w: 50, h: 100, tone: "amber" }],
};

const HEALTH = { saveProblem: null, diskFull: false, skipped: [], reach: "ok" };

const PREFERENCES = {
  launch: "last",
  theme: "system",
  close: "tray",
  singleKeys: "on",
  exchangeRates: "off",
  minimap: "shown",
  navigation: "auto",
  wheel: "pans",
  cursors: "shown",
  alignment: "on",
  bringing: "follow",
  toolbar: "always",
  grid: "dots",
  spelling: "on",
  proximity: "off",
  smartDrawing: "off",
  linkPreviews: "off",
  updates: "on",
  language: "auto",
  motion: "system",
  contrast: "off",
  precise: "off",
};

/**
 * An app snapshot as the core sends one with a vault open.
 */
function appSnapshot(): Record<string, unknown> {
  // Every field the core fills, with a vault open, a board summarized and an agent waiting.
  return {
    vault: { id: VAULT, name: "My vault", path: "C:\\Users\\Sam\\Documents\\My vault" },
    entries: [{ ...ENTRY, kind: "project", documentId: null, id: "0@1" }, ENTRY],
    recent: [{
      id: VAULT,
      path: "/home/sam/My vault",
      name: "My vault",
      lastOpened: "2026-10-07T01:00:00.000Z",
      status: null,
    }],
    defaultLocation: "/home/sam/Documents",
    person: "Sam",
    summaries: { [BOARD]: SUMMARY },
    removed: [{
      id: "5f2c8c56-6f39-4d7b-9a43-2a9e2d0b1f3e",
      removedAt: "2026-10-07T01:00:00.000Z",
      kind: "project",
      name: "Old",
      parent: null,
      boards: 2,
    }],
    agentEndpoint: "http://127.0.0.1:47321/mcp",
    folderDialog: true,
    approvals: [{ id: "a1", name: "Research", status: "waiting" }],
    preferences: PREFERENCES,
    version: "0.5.0",
    opening: null,
    health: HEALTH,
    crash: null,
    working: [BOARD],
    whatsNew: { version: "0.5.0", sections: [{ title: "Added", items: ["Tray"] }], unseen: true },
    update: { state: "none" },
    lostVault: null,
    closeAsked: false,
    exchangeRates: { day: "2026-10-06", checked: "2026-10-06T16:05:00.000Z", problem: null },
  };
}

Deno.test("app snapshot: reads the app as the core sends it, with no vault and with one", () => {
  const withVault = appSnapshot();
  assertEquals(check(APP_SNAPSHOT, withVault).ok, true);
  const empty = { ...withVault, vault: null, entries: [], summaries: {}, removed: [], working: [] };
  assertEquals(check(APP_SNAPSHOT, empty).ok, true);
  // No rates kept, a failed fetch, and an older core that sends no status at all.
  const none = { day: null, checked: null, problem: "the rates service answered 503" };
  assertEquals(check(APP_SNAPSHOT, { ...withVault, exchangeRates: none }).ok, true);
  const { exchangeRates: _left, ...older } = withVault;
  assertEquals(check(APP_SNAPSHOT, older).ok, true);
});

Deno.test("app snapshot: whether the agent address moved is a plain true or false, and an older core sends none (ADR-0684)", () => {
  const good = appSnapshot();
  for (const moved of [true, false]) {
    const read = check(APP_SNAPSHOT, { ...good, agentEndpointMoved: moved });
    assert(read.ok, `${moved} is read`);
    assertEquals(read.value.agentEndpointMoved, moved);
  }
  const older = check(APP_SNAPSHOT, good);
  assert(older.ok, "a core that does not send it is read");
  assertEquals(older.value.agentEndpointMoved, undefined);
  // Anything but a boolean is refused at its own path, hostile shapes included.
  for (const moved of ["true", 1, null, [], {}, { __proto__: { moved: true } }]) {
    const read = check(APP_SNAPSHOT, { ...good, agentEndpointMoved: moved });
    assert(!read.ok, `${JSON.stringify(moved)} is refused`);
  }
});

Deno.test("app snapshot: a field the contract does not describe is refused by its path", () => {
  // Each case changes one part of a good snapshot and names the path the refusal must point at.
  const cases: [Record<string, unknown>, string][] = [
    [{ entries: [{ ...ENTRY, name: "x".repeat(MAX_ENTRY_NAME + 1) }] }, "value.entries[0].name"],
    [{ entries: [{ ...ENTRY, kind: "folder" }] }, "value.entries[0].kind"],
    [{ entries: [{ ...ENTRY, id: "__proto__" }] }, "value.entries[0].id"],
    [{ entries: [{ ...ENTRY, documentId: "not a board" }] }, "value.entries[0].documentId"],
    [{ entries: [{ ...ENTRY, icon: "<img src=x>" }] }, "value.entries[0].icon"],
    [{ entries: [{ ...ENTRY, tone: "Blue" }] }, "value.entries[0].tone"],
    [{ summaries: { [BOARD]: { ...SUMMARY, notes: -1 } } }, `value.summaries["${BOARD}"].notes`],
    [{ summaries: { notABoard: SUMMARY } }, "value.summaries"],
    [{ preferences: { ...PREFERENCES, theme: "pink" } }, "value.preferences.theme"],
    [{ preferences: { ...PREFERENCES, exchangeRates: "yes" } }, "value.preferences.exchangeRates"],
    // The exchange rates status: a day not written as a date, a long problem, a missing field.
    [
      { exchangeRates: { day: "Oct 6", checked: null, problem: null } },
      "value.exchangeRates.day",
    ],
    [
      { exchangeRates: { day: null, checked: null, problem: "x".repeat(501) } },
      "value.exchangeRates.problem",
    ],
    [{ exchangeRates: { day: null, checked: null } }, "value.exchangeRates"],
    [{ update: { state: "ready" } }, "value.update.state"],
    [{ health: { ...HEALTH, reach: "far" } }, "value.health.reach"],
    [{ health: { ...HEALTH, newerBoards: ["__proto__"] } }, "value.health.newerBoards[0]"],
    [{ health: { ...HEALTH, newerBoards: "all" } }, "value.health.newerBoards"],
    [{ health: { ...HEALTH, journalUnread: "yes" } }, "value.health.journalUnread"],
    [{ working: ["x"] }, "value.working[0]"],
    [{ extra: true }, "value"],
  ];
  // Every changed snapshot is refused, at the path of the part that was changed.
  for (const [change, path] of cases) {
    const result = check(APP_SNAPSHOT, { ...appSnapshot(), ...change });
    assert(!result.ok, path);
    assertEquals(result.problem.path, path);
  }
});

Deno.test("app snapshot: hostile: prototype names, inherited fields and odd values never read", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const summaries = JSON.parse(`{"${word}": ${JSON.stringify(SUMMARY)}}`);
      // A summary is kept under a board id, which no prototype name is.
      assertEquals(check(APP_SNAPSHOT, { ...appSnapshot(), summaries }).ok, false, word);
    }
    for (const value of [...VALUE_EDGES, Object.create(appSnapshot())]) {
      assertEquals(check(APP_SNAPSHOT, value).ok, false);
    }
  });
});

Deno.test("tree entry: names at the edges are text, and a name past the limit is refused", () => {
  for (const name of TEXT_EDGES) {
    const read = check(TREE_ENTRY, { ...ENTRY, name });
    // A name is whole text: a lone half of a character pair is refused, as is a long one.
    const whole = !/[\uD800-\uDFFF]/u.test(name);
    assertEquals(
      read.ok,
      whole && name.length <= MAX_ENTRY_NAME,
      JSON.stringify(name.slice(0, 20)),
    );
  }
  assertEquals(check(TREE_ENTRY, { ...ENTRY, starred: true, icon: "ms:rocket_launch" }).ok, true);
  assertEquals(check(TREE_ENTRY, { ...ENTRY, starred: undefined }).ok, false);
});

Deno.test("board summary: tiles are percentages of the card, at most MAX_TILES", () => {
  for (const value of NUMERIC_EDGES) {
    const read = check(BOARD_SUMMARY, { ...SUMMARY, tiles: [{ ...SUMMARY.tiles[0], x: value }] });
    assertEquals(read.ok, value >= 0 && value <= 100, String(value));
  }
  const tile = { x: 0, y: 0, w: 1, h: 1, tone: "blue" };
  assertEquals(check(BOARD_SUMMARY, { ...SUMMARY, tiles: Array(MAX_TILES).fill(tile) }).ok, true);
  assertEquals(
    check(BOARD_SUMMARY, { ...SUMMARY, tiles: Array(MAX_TILES + 1).fill(tile) }).ok,
    false,
  );
});

Deno.test("board summary: a tile may carry a sticky color's name or a hex color, nothing else (#4118)", () => {
  const tile = { x: 0, y: 0, w: 1, h: 1, tone: "amber" };
  const read = (color: unknown) =>
    check(BOARD_SUMMARY, { ...SUMMARY, tiles: [{ ...tile, color }] });
  for (const color of ["light_yellow", "blue", "dark_green", "#a1b2c3"]) {
    assertEquals(read(color).ok, true, color);
  }
  for (
    const color of ["Blue", "light yellow", "#A1B2C3", "#abc", "red; x", "x".repeat(13), "", 3]
  ) {
    assertEquals(read(color).ok, false, String(color));
  }
  // A tile with no color is what an older core sends.
  assertEquals(check(BOARD_SUMMARY, { ...SUMMARY, tiles: [tile] }).ok, true);
});

Deno.test("update status: none, ready with a version, or failed with a reason", () => {
  assertEquals(check(UPDATE_STATUS, { state: "none" }).ok, true);
  assertEquals(check(UPDATE_STATUS, { state: "ready", version: "0.6.0" }).ok, true);
  assertEquals(
    check(UPDATE_STATUS, { state: "failed", version: "0.6.0", reason: "offline" }).ok,
    true,
  );
  for (const value of [{ state: "none", version: "1" }, { state: "failed", version: "1" }, {}]) {
    assertEquals(check(UPDATE_STATUS, value).ok, false, JSON.stringify(value));
  }
});

Deno.test("vault snapshot: the open vault's part of the app snapshot, under its id", () => {
  const app = appSnapshot();
  const vault = {
    vault: VAULT,
    entries: app["entries"],
    summaries: app["summaries"],
    removed: app["removed"],
    working: app["working"],
    health: app["health"],
  };
  assertEquals(check(VAULT_SNAPSHOT, vault).ok, true);
  assertEquals(check(VAULT_SNAPSHOT, { ...vault, vault: "__proto__" }).ok, false);
});

Deno.test("core events: every app and vault event is described, none as an open value", () => {
  const document = JSON.stringify(coreApiDocument());
  assert(!document.includes("described once it is read by schemas"));
  const events: [string, unknown][] = [
    ["app.snapshot", appSnapshot()],
    ["agent.approvals", { approvals: [{ id: "a", name: "Research", status: "expired" }] }],
    ["vault.tree", { entries: [ENTRY] }],
    ["vault.summary", { board: BOARD, summary: SUMMARY }],
    ["vault.removed", { removed: [] }],
    ["vault.health", { health: HEALTH }],
    ["vault.health", { health: { ...HEALTH, journalUnread: true } }],
    ["boards.working", { boards: [BOARD] }],
  ];
  for (const [name, data] of events) {
    const kind = CORE_EVENTS.get(name);
    assert(kind !== undefined, name);
    assertEquals(check(kind.data, data).ok, true, name);
    assertEquals(
      check(kind.data, { ...(typeof data === "object" ? data : {}), extra: 1 }).ok,
      false,
    );
  }
});

Deno.test("tree change: the tree after an edit, the entry it made and a new board's document", () => {
  assertEquals(check(TREE_CHANGE, { entries: [ENTRY], created: ENTRY.id, board: BOARD }).ok, true);
  assertEquals(check(TREE_CHANGE, { entries: [], created: null, board: null }).ok, true);
  const cases: [Record<string, unknown>, string][] = [
    [{ created: "__proto__" }, "value.created"],
    [{ board: "constructor" }, "value.board"],
    [{ entries: [{ ...ENTRY, kind: "folder" }] }, "value.entries[0].kind"],
    [{ board: undefined }, "value.board"],
  ];
  for (const [change, path] of cases) {
    const result = check(TREE_CHANGE, { entries: [ENTRY], created: null, board: null, ...change });
    assert(!result.ok, path);
    assertEquals(result.problem.path, path);
  }
});

Deno.test("export result: the folder written into and the files, at most MAX_EXPORT_FILES", () => {
  const folder = "C:\\Users\\Sam\\Export";
  assertEquals(check(EXPORT_RESULT, { folder, written: ["Budget.md", "Plan.canvas"] }).ok, true);
  const many = Array(MAX_EXPORT_FILES).fill("a.md");
  assertEquals(check(EXPORT_RESULT, { folder, written: many }).ok, true);
  assertEquals(check(EXPORT_RESULT, { folder, written: [...many, "b.md"] }).ok, false);
  assertEquals(
    check(EXPORT_RESULT, { folder: "x".repeat(MAX_FOLDER_PATH + 1), written: [] }).ok,
    false,
  );
  assertEquals(check(EXPORT_RESULT, { folder, written: [7] }).ok, false);
});

Deno.test("close check: unsaved changes and at most ten agents, by name", () => {
  assertEquals(check(CLOSE_CHECK, { unsaved: false, agents: [] }).ok, true);
  const ten = Array.from({ length: 10 }, (_, index) => `agent ${index}`);
  assertEquals(check(CLOSE_CHECK, { unsaved: true, agents: ten }).ok, true);
  assertEquals(check(CLOSE_CHECK, { unsaved: true, agents: [...ten, "eleventh"] }).ok, false);
  assertEquals(check(CLOSE_CHECK, { unsaved: "no", agents: [] }).ok, false);
  assertEquals(check(CLOSE_CHECK, { unsaved: false }).ok, false);
});

/**
 * An agent as `vault.agent.list` lists it (#1558).
 */
const AGENT = {
  id: "0123456789abcdef",
  name: "Research agent",
  permissions: { reach: "vault", write: true },
  keyed: true,
  mcpMode: "tools",
  createdAt: "2026-11-18T09:00:00.000Z",
};

/**
 * A page of what others changed as `vault.board.changed.list` answers it (#4348).
 */
const CHANGED = {
  rows: [{
    id: "block:n1:person:Sam",
    writer: { kind: "person", name: "Sam" },
    of: "block",
    item: "n1",
    kinds: ["added"],
    at: 1_766_600_000_000,
    note: null,
  }],
  total: 1,
  writers: [{ writer: { kind: "person", name: "Sam" }, rows: 1 }],
  point: { heads: ["7@1"], at: 1_766_600_000_000 },
  unplaced: 0,
};

Deno.test("command answer: any one command's answer, and nothing in between", () => {
  const answers: unknown[] = [
    { entries: [ENTRY], created: null, board: null },
    appSnapshot(),
    { folder: "/home/sam/Export", written: [] },
    { shown: true },
    { reopened: false },
    { thread: "t-planner", boards: [], restored: 0, kept: 0 },
    { agents: [AGENT] },
    {
      agent: AGENT,
      key: `notorious_${AGENT.id}_${"a".repeat(64)}`,
      url: "http://127.0.0.1:47321/mcp",
    },
    { agent: AGENT },
    { revoked: AGENT.id },
    // The chat's card answer and a turn's Undo and Redo (#3846), which a board reads through this union.
    { answered: true },
    // The model menu's lists (#3845): a provider with models, one with none, and no list at all.
    {
      lists: [{ provider: "01JB8Q00000000000000000PR1", read: 1, cut: false, models: ["a", "b"] }],
    },
    { lists: [{ provider: "01JB8Q00000000000000000PR1", read: 1, cut: true, models: [] }] },
    { lists: [] },
    { done: true, blocks: 8, kept: 1, nothing: false, refused: null },
    { done: false, blocks: 0, kept: 0, nothing: true, refused: null },
    { done: false, blocks: 0, kept: 0, nothing: false, refused: "another writer holds a lock" },
    // What others changed since a point (#4348): a page with a row, and a first look with none.
    CHANGED,
    { ...CHANGED, rows: [], total: 0, writers: [] },
    // Where the person last looked at a board (#4330): a list that stands, and none.
    { since: CHANGED.point },
    { since: null },
  ];
  for (const answer of answers) {
    assertEquals(check(COMMAND_ANSWER, answer).ok, true, JSON.stringify(answer).slice(0, 40));
  }
  // A key of the wrong shape is no answer: the page never takes it for a key.
  const shortKey = { agent: AGENT, key: "notorious_short", url: "http://127.0.0.1:47321/mcp" };
  for (
    const answer of [
      { shown: true, reopened: true },
      { shown: "yes" },
      {},
      null,
      [],
      shortKey,
      // Near misses of a turn's answer and the card's answer are no answers.
      { answered: "yes" },
      { lists: "none" },
      { lists: [{ provider: "p", read: 1, cut: false, models: [] }] },
      { lists: [], extra: true },
      { answered: true, run: "r" },
      { done: true, blocks: 8, kept: "1", nothing: false, refused: null },
      { done: true, blocks: -1, kept: 0, nothing: false, refused: null },
      { done: true, blocks: 8, kept: 0, nothing: false },
      { done: true, blocks: 8, kept: 0, nothing: false, refused: "x".repeat(401) },
      { ...CHANGED, point: null },
      { ...CHANGED, total: -1 },
      { ...CHANGED, rows: [{ ...CHANGED.rows[0], kinds: ["painted"] }] },
      { ...CHANGED, folder: "/home/sam" },
      { since: { ...CHANGED.point, heads: [] } },
      { since: "7@1" },
      { since: null, standing: true },
    ]
  ) {
    assertEquals(check(COMMAND_ANSWER, answer).ok, false, JSON.stringify(answer));
  }
});

Deno.test("command answer: hostile: prototype names and inherited answers are refused", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const named = JSON.parse(`{"shown": true, "${word}": true}`);
      assertEquals(check(COMMAND_ANSWER, named).ok, false, word);
      assertEquals(check(FOLDER_CHOSEN, word).ok, true, "a folder is any path text");
    }
    for (const value of [Object.create({ shown: true }), Object.create({ reopened: true })]) {
      assertEquals(check(COMMAND_ANSWER, value).ok, false);
    }
  });
});

Deno.test("thread discarded: each board's counts and refusal, and the totals", () => {
  const board = { board: BOARD, changes: 3, restored: 2, kept: 1, refused: null };
  const answer = { thread: "t-planner", boards: [board], restored: 2, kept: 1 };
  assertEquals(check(THREAD_DISCARDED, answer).ok, true);
  const refused = { ...board, refused: "Sam has n1 locked" };
  assertEquals(check(THREAD_DISCARDED, { ...answer, boards: [refused] }).ok, true);
  // The edges: a board list at the limit is read, one past it and a refusal past
  // MAX_REFUSAL_MESSAGE are not, nor are counts that are not whole and at least zero.
  const full = Array.from({ length: MAX_THREAD_SUMMARY_BOARDS }, () => board);
  assertEquals(check(THREAD_DISCARDED, { ...answer, boards: full }).ok, true);
  assertEquals(check(THREAD_DISCARDED, { ...answer, boards: [...full, board] }).ok, false);
  const long = { ...board, refused: "x".repeat(2_001) };
  assertEquals(check(THREAD_DISCARDED, { ...answer, boards: [long] }).ok, false);
  for (const count of [-1, 0.5, Number.NaN, Infinity, "2", null]) {
    assertEquals(check(THREAD_DISCARDED, { ...answer, restored: count }).ok, false, String(count));
  }
  for (const thread of ["", "has space", "x".repeat(65), "<script>"]) {
    assertEquals(check(THREAD_DISCARDED, { ...answer, thread }).ok, false, thread);
  }
});

Deno.test("thread state: open, accepted or discarded, with when, and nothing else", () => {
  for (const state of THREAD_STATES) {
    const stateAt = state === "open" ? null : 1_700_000_000_000;
    assertEquals(check(THREAD_STATE, { thread: "t-planner", state, stateAt }).ok, true, state);
    assertEquals(check(COMMAND_ANSWER, { thread: "t-planner", state, stateAt }).ok, true, state);
  }
  const good = { thread: "t-planner", state: "accepted", stateAt: 5 };
  const refused: Record<string, unknown>[] = [
    { state: "pending" },
    { state: "__proto__" },
    { stateAt: -1 },
    { stateAt: 0.5 },
    { stateAt: "5" },
    { thread: "a b" },
    { thread: "x".repeat(65) },
    { extra: true },
  ];
  for (const fields of refused) {
    assertEquals(check(THREAD_STATE, { ...good, ...fields }).ok, false, JSON.stringify(fields));
  }
  // A summary carries the same state; a listing carries one per thread it names.
  const summary = {
    id: "t-planner",
    author: null,
    startedAt: 1,
    lastAt: 2,
    boards: [BOARD],
    state: "discarded",
    stateAt: 3,
  };
  assertEquals(check(THREAD_SUMMARY, summary).ok, true);
  assertEquals(check(THREAD_SUMMARY, { ...summary, state: "closed" }).ok, false);
  const listing = { entries: [], threads: ["t-planner"], states: [good] };
  assertEquals(check(ACTIVITY_LISTED, listing).ok, true);
  assertEquals(check(ACTIVITY_LISTED, { entries: [], threads: [] }).ok, false, "states is named");
});

Deno.test("folder chosen: a path, or null when the person canceled", () => {
  assertEquals(check(FOLDER_CHOSEN, null).ok, true);
  assertEquals(check(FOLDER_CHOSEN, "D:\\Notes").ok, true);
  assertEquals(check(FOLDER_CHOSEN, "x".repeat(MAX_FOLDER_PATH + 1)).ok, false);
  for (const value of [undefined, 0, {}, []]) {
    assertEquals(check(FOLDER_CHOSEN, value).ok, false, String(value));
  }
});

Deno.test("board reopened: whether the stopped board opened again, and nothing else", async () => {
  assertEquals(check(BOARD_REOPENED, { reopened: true }).ok, true);
  assertEquals(check(BOARD_REOPENED, { reopened: false }).ok, true);
  // The answer is one of COMMAND_ANSWER's parts, so command.run's reply reads it too.
  assertEquals(check(COMMAND_ANSWER, { reopened: true }).ok, true);
  for (const value of [{}, { reopened: "yes" }, { reopened: 1 }, { reopened: null }, null, []]) {
    assertEquals(check(BOARD_REOPENED, value).ok, false, JSON.stringify(value));
  }
  await expectPrototypeUntouched(() => {
    for (const value of VALUE_EDGES) assertEquals(check(BOARD_REOPENED, value).ok, false);
    for (const word of PROTOTYPE_WORDS) {
      const odd = JSON.parse(`{"reopened":true,${JSON.stringify(word)}:1}`);
      // A field beyond the model's own is refused whole, whatever it is named.
      assertEquals(check(BOARD_REOPENED, odd).ok, false, word);
    }
  });
});

Deno.test("agent answer: a turn's changes carry the ids Show points at, or none from an older core, and hostile ids are refused (#3844)", () => {
  const changes = { turn: "T-1", board: BOARD, blocks: 2, steps: 1 };
  const answer = (value: unknown) => ({
    answer: { ok: true, text: "Done", thread: "t-1", code: null, changes: value },
  });
  assertEquals(check(AGENT_ANSWER, answer({ ...changes, ids: ["a", "n1"] })).ok, true);
  assertEquals(check(AGENT_ANSWER, answer({ ...changes, ids: [] })).ok, true);
  assertEquals(check(AGENT_ANSWER, answer(changes)).ok, true, "an older core sends no ids");
  // The list is capped, each id is a short word, and nothing else rides along.
  assertEquals(
    check(AGENT_ANSWER, answer({ ...changes, ids: Array.from({ length: 1_001 }, () => "a") })).ok,
    false,
  );
  assertEquals(check(AGENT_ANSWER, answer({ ...changes, ids: ["x".repeat(65)] })).ok, false);
  assertEquals(check(AGENT_ANSWER, answer({ ...changes, ids: [""] })).ok, false);
  assertEquals(check(AGENT_ANSWER, answer({ ...changes, ids: [5] })).ok, false);
  assertEquals(check(AGENT_ANSWER, answer({ ...changes, ids: "a" })).ok, false);
  assertEquals(check(AGENT_ANSWER, answer({ ...changes, extra: 1 })).ok, false);
  // The board's reply to command.run reads it as one of its answers.
  assertEquals(check(COMMAND_ANSWER, answer({ ...changes, ids: ["a"] })).ok, true);
});
