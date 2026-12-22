/**
 * @module
 * The core's half of an agent's content read (#1677): the type comes from the block's kind, the
 * owner's group is checked before anything opens, an owner that is off still answers the plain
 * window, and the window is read once through the content views and let go. Hostile: a kind that
 * takes no content, groups that leave the owner out, prototype names and oversized input, a
 * document that will not open, a window that never answers, and a runner with no content views.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { AGENT_CONTENT_WINDOW } from "@notorious/commands";
import type { ContentWindowMessage } from "@notorious/plugins";
import { IOError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { type AgentContentViews, agentContentWindow } from "../src/agentContentReads.ts";
import { type ContentPoolPart, ContentViews } from "../src/contentViews.ts";
import type { LostDocument } from "../src/contentPool.ts";
import { keyedVaultRunner } from "../src/agentKeys.ts";
import { contentOwnerOf, namedPointed } from "../src/vaultSearch.ts";
import type { AgentKeys } from "../src/agentKeys.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const ASSET = "01JB8Q00000000000000000DAT";
const REQUEST = { start: 40_000, count: 100, fields: ["name"] };

/**
 * A window answer of `rows` rows from `start`.
 */
function windowOf(start: number, rows: number): ContentWindowMessage {
  return {
    kind: "window",
    window: {
      sequence: 1,
      start,
      total: 50_000,
      fields: ["name"],
      rows: Array.from({ length: rows }, (_, at) => ({ id: `r${start + at}`, values: ["x"] })),
    },
  };
}

/**
 * Content views that record each read and answer `message`.
 */
function recordingViews(message: ContentWindowMessage, on = true) {
  const reads: { board: string; block: string; document: string; type: string }[] = [];
  const views: AgentContentViews = {
    ownerOn: () => on,
    readOnce: (board, block, pointer) => {
      reads.push({ board, block, document: pointer.document, type: pointer.type });
      return Promise.resolve(message);
    },
  };
  return { views, reads };
}

/**
 * The gateway's question for a table block.
 */
function asked(more: Record<string, unknown> = {}) {
  return {
    board: BOARD,
    block: "t1",
    kind: "table",
    asset: ASSET,
    request: REQUEST,
    groups: null,
    ...more,
  };
}

Deno.test("agent content read: a table's dataset is read once through the views, with its owner", async () => {
  const { views, reads } = recordingViews(windowOf(40_000, 100));
  const answer = await agentContentWindow(views, asked());
  assertEquals(reads, [{ board: BOARD, block: "t1", document: ASSET, type: "dataset" }]);
  assertEquals(answer.owner, "tables");
  assertEquals(answer.type, "dataset");
  assert(answer.allowed && answer.on);
  assertEquals(answer.message?.kind, "window");
});

Deno.test("agent content read: groups without the owner are refused before anything opens", async () => {
  const { views, reads } = recordingViews(windowOf(0, 1));
  for (const groups of [[], ["core"], ["connectors", "core"], ["tablesx"], ["table"]]) {
    const answer = await agentContentWindow(views, asked({ groups }));
    assertEquals(answer, { owner: "tables", type: "dataset", on: true, allowed: false });
  }
  // A look-alike group is no group name at all: refused as input.
  for (const groups of [["Tables"], ["tables "], ["tаbles"]]) {
    await assertRejects(() => agentContentWindow(views, asked({ groups })));
  }
  assertEquals(reads, [], "no document was opened");
  const allowed = await agentContentWindow(views, asked({ groups: ["core", "tables"] }));
  assert(allowed.allowed);
});

Deno.test("agent content read: an owner that is off still answers the plain window, saying so", async () => {
  const { views } = recordingViews(windowOf(0, 2), false);
  const answer = await agentContentWindow(views, asked());
  assertEquals(answer.on, false);
  assertEquals(answer.message?.kind, "window");
});

Deno.test("agent content read: a kind that takes no content opens nothing and names no owner", async () => {
  const { views, reads } = recordingViews(windowOf(0, 1));
  for (const kind of ["note", "sticky", "frame", "constructor", "toString"]) {
    const answer = await agentContentWindow(views, asked({ kind }));
    assertEquals(answer.owner, null, kind);
    assertEquals(answer.message, { kind: "refused", reason: "unreadable" });
  }
  assertEquals(reads, []);
});

Deno.test("agent content read: hostile input is refused before any read", async () => {
  const { views, reads } = recordingViews(windowOf(0, 1));
  const hostile: Record<string, unknown>[] = [
    asked({ asset: "../../vault.json" }),
    asked({ asset: "x".repeat(10_000) }),
    asked({ board: "<script>" }),
    asked({ groups: Array.from({ length: 300 }, () => "tables") }),
    asked({ extra: true }),
    ...PROTOTYPE_WORDS.map((word) => asked({ block: word, kind: word })),
  ];
  for (const input of hostile) {
    try {
      const answer = await agentContentWindow(views, input);
      // A prototype name that reads as an id is a kind no plugin owns: nothing opens.
      assertEquals(answer.owner, null, JSON.stringify(input).slice(0, 80));
    } catch (error) {
      assert(error instanceof Error, "refused with a typed error");
    }
  }
  assertEquals(reads, []);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

/**
 * Views over a pool that answers each window with `answer`, or never when it is null, or fails
 * to open when `fail` is set.
 */
function viewsOver(answer: ContentWindowMessage | null, fail = false) {
  const closed: number[] = [];
  const released: string[] = [];
  let next = 0;
  // Each window answers at once when an answer is given, and records its close.
  const pool: ContentPoolPart = {
    open: () =>
      fail ? Promise.reject(new IOError({ message: "the vault moved" })) : Promise.resolve(true),
    setFloor: () => Promise.resolve(),
    holdersOf: () => [],
    release: () => Promise.resolve(),
    onLost: (_listener: (lost: readonly LostDocument[]) => void) => () => {},
    window: (_viewer, _request, listener) => {
      const id = next++;
      if (answer !== null) listener(answer);
      return () => closed.push(id);
    },
  };
  // Nothing an agent read does may reach the page, so every emit is recorded.
  const views = new ContentViews({
    pool: () => Promise.resolve(pool),
    pointerOf: () => Promise.resolve(null),
    plugin: () => null,
    floorOf: () => Promise.resolve({ floor: 0, window: false }),
    load: () =>
      Promise.resolve({
        state: new Uint8Array(),
        saved: new Uint8Array(),
        changes: new MessageChannel().port1,
      }),
    emit: () => released.push("emitted"),
  });
  return { views, closed, released };
}

const PLUGIN = { owner: "tables", installed: 1 };
const POINTER = { document: ASSET, type: "dataset" };

Deno.test("content views readOnce: the first window answers, the window closes, and nothing reaches the page", async () => {
  const { views, closed, released } = viewsOver(windowOf(40_000, 100));
  const message = await views.readOnce(BOARD, "t1", POINTER, PLUGIN, REQUEST);
  assertEquals(message.kind, "window");
  assertEquals(closed, [0], "the window was closed once its answer came");
  assertEquals(released, [], "the page heard nothing");
  assertEquals(views.ownerOn("dataset"), false, "the stand-in's plugin is off");
});

Deno.test("content views readOnce: a refusal from the worker is the answer", async () => {
  const { views } = viewsOver({ kind: "refused", reason: "unknown_field" });
  assertEquals(await views.readOnce(BOARD, "t1", POINTER, PLUGIN, REQUEST), {
    kind: "refused",
    reason: "unknown_field",
  });
});

Deno.test("content views readOnce: a window that never answers is unreadable once the wait ends", async () => {
  const { views, closed } = viewsOver(null);
  const message = await views.readOnce(BOARD, "t1", POINTER, PLUGIN, REQUEST, 5);
  assertEquals(message, { kind: "refused", reason: "unreadable" });
  assertEquals(closed, [0], "the window it waited on was closed");
});

Deno.test("content views readOnce: a document that will not open is unreadable, and logged", async () => {
  const { views } = viewsOver(windowOf(0, 1), true);
  const lines: string[] = [];
  routeErrorLog(() => {})();
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    const message = await views.readOnce(BOARD, "t1", POINTER, PLUGIN, REQUEST);
    assertEquals(message, { kind: "refused", reason: "unreadable" });
  } finally {
    restore();
  }
  assert(lines.length > 0, "the failure was logged");
});

/**
 * Agent keys that are never asked in these tests.
 */
const NO_KEYS: Pick<AgentKeys, "run"> = {
  run: () => Promise.reject(new IOError({ message: "no agent command here" })),
};

Deno.test("keyed vault runner: the content window goes to the content views, every other command on", async () => {
  const { views, reads } = recordingViews(windowOf(0, 1));
  const others: string[] = [];
  const runner = keyedVaultRunner(NO_KEYS, {
    runAgentCommand: (command) => {
      others.push(command);
      return Promise.resolve(null);
    },
    contentViews: views,
  });
  await runner(AGENT_CONTENT_WINDOW, asked(), null, "agent-1");
  await runner("vault.search", {}, null, "agent-1");
  assertEquals(reads.length, 1);
  assertEquals(others, ["vault.search"]);
});

Deno.test("keyed vault runner: with no content views the content window is refused", async () => {
  const runner = keyedVaultRunner(NO_KEYS, { runAgentCommand: () => Promise.resolve(null) });
  await assertRejects(() => runner(AGENT_CONTENT_WINDOW, asked(), null, "agent-1"));
});

Deno.test("agent content read: a search match names the owner of what each block shows, for the gateway's groups", () => {
  assertEquals(contentOwnerOf("table"), "tables");
  // A kind that shows no content, an unknown kind and prototype names have no owner.
  assertEquals(contentOwnerOf("sticky"), null);
  for (const word of [...PROTOTYPE_WORDS, "nope"]) assertEquals(contentOwnerOf(word), null);
  const named = namedPointed([{
    asset: ASSET,
    entry: "r1",
    score: 1,
    blocks: [{ board: BOARD, id: "t1", kind: "table" }, { board: BOARD, id: "s1", kind: "sticky" }],
  }], new Map([[BOARD, "Plan"]]));
  assertEquals(named[0]?.blocks.map((block) => block.owner), ["tables", null]);
});
