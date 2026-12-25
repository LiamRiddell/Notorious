/**
 * @module
 * Who `vault.board.changed.list` answers, and about which vault (#4348, ADR-0712). The person is
 * told of what everybody else did, an agent of what everybody else did, each by the name their own
 * changes are signed with; a board of another vault is as unknown as one that was never made. What a
 * page holds is tried in `changedSince.test.ts`.
 */
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import type { RunnerScope } from "@notorious/mcp-gateway";
import {
  type BoardPoint,
  CHANGED_PAGE,
  type ChangedPage,
  type ChangedWriter,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { HISTORY_STAND_INS } from "./historyStandIns.ts";
import { boardInProject } from "./projectKit.ts";
import { OPEN_TICKET } from "./ticketStandIn.ts";

const LIST = "vault.board.changed.list";
const SAM: ChangedWriter = { kind: "person", name: "Sam" };
const RESEARCH: ChangedWriter = { kind: "agent", name: "Research" };

/**
 * The key the agent came with, which is never the name its changes are signed with.
 */
const KEY = "key-1";

/**
 * The scope of the agent "Research", which may use every board of its vault.
 */
const SCOPE: RunnerScope = {
  groups: null,
  boards: "all",
  name: "Research",
  thread: "",
  ticket: OPEN_TICKET,
};

/**
 * What a test gets: Sam's core, where its files are, and a vault with the board "Plan" in it.
 */
interface Opened {
  readonly core: AppCore;
  readonly appState: MemoryAppState;
  readonly root: string;
  readonly vault: string;
  readonly board: string;
}

function startCore(appState: MemoryAppState, root: string): Promise<AppCore> {
  return AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    pluginCommands: [HISTORY_STAND_INS],
  }, () => newId());
}

async function withPlan(run: (opened: Opened) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-changed-" }));
  const appState = new MemoryAppState();
  const core = await startCore(appState, root);
  try {
    const made = await core.createVault("Trip", join(root, "Documents"));
    const board = present((await boardInProject(core, "Plan")).board);
    await run({ core, appState, root, vault: present(made.vault).id, board });
  } finally {
    try {
      await core.close();
    } finally {
      await removeWithRetry(root);
    }
  }
}

/**
 * Adds the note `id` to `board` as `writer`, on a connection of its own.
 */
async function adds(core: AppCore, board: string, writer: ChangedWriter, id: string) {
  const client = new CollaborationClient(await core.connectAgent(board));
  try {
    await client.hello(writer);
    await client.subscribe(board);
    const block = { id, kind: "note", x: 0, y: 0, w: 200, h: 200 };
    const reply = await client.run(board, [{ command: "board.block.add", input: { block } }]);
    assertEquals(reply.type, "done", JSON.stringify(reply));
  } finally {
    client.close();
  }
}

/**
 * The page a call answered, failing the test when it is none.
 */
function pageOf(answer: unknown): ChangedPage {
  const read = check(CHANGED_PAGE, answer);
  assert(read.ok, JSON.stringify(answer));
  return read.value;
}

/**
 * The page the agent "Research" is answered for `input`, in `vault` or the one on screen.
 */
async function agentLists(core: AppCore, input: unknown, vault: string | null = null) {
  return pageOf(await core.runAgentCommand(LIST, input, vault, SCOPE, KEY));
}

/**
 * The rows of a page as `kind name: item`, in the order of their words.
 */
function lines({ rows }: ChangedPage): string[] {
  return rows.map(({ writer, item }) => `${writer?.kind} ${writer?.name}: ${item}`).sort();
}

async function pointOf(core: AppCore, board: string): Promise<BoardPoint> {
  return (await agentLists(core, { board })).point;
}

Deno.test("changed list: without a point both are told the point the board is at and no changes", async () => {
  await withPlan(async ({ core, board }) => {
    await adds(core, board, RESEARCH, "r1");
    await adds(core, board, SAM, "s1");
    const person = pageOf(await core.runCommand(LIST, { board }));
    const agent = await agentLists(core, { board });
    assertEquals([person.rows, person.total, person.writers], [[], 0, []]);
    assertEquals([agent.rows, agent.total, agent.writers], [[], 0, []]);
    assertEquals(agent.point.heads, person.point.heads);
  });
});

Deno.test("changed list: the person is told what others changed, and not their own", async () => {
  await withPlan(async ({ core, board }) => {
    const point = await pointOf(core, board);
    await adds(core, board, SAM, "s1");
    await adds(core, board, RESEARCH, "r1");
    const page = pageOf(await core.runCommand(LIST, { board, point }));
    assertEquals(lines(page), ["agent Research: r1"]);
    assertEquals([page.total, page.writers], [1, [{ writer: RESEARCH, rows: 1 }]]);
    // The point it was given is where the next list starts, and nothing came after it.
    const next = pageOf(await core.runCommand(LIST, { board, point: page.point }));
    assertEquals([next.rows, next.total], [[], 0]);
  });
});

Deno.test("changed list: an agent is known by the name it signs with, never by its key or its name alone", async () => {
  await withPlan(async ({ core, board }) => {
    const point = await pointOf(core, board);
    await adds(core, board, RESEARCH, "r1");
    await adds(core, board, SAM, "s1");
    await adds(core, board, { kind: "agent", name: KEY }, "k1");
    // A person who is called what the agent is called is somebody else.
    await adds(core, board, { kind: "person", name: "Research" }, "p1");
    assertEquals(lines(await agentLists(core, { board, point })), [
      `agent ${KEY}: k1`,
      "person Research: p1",
      "person Sam: s1",
    ]);
  });
});

Deno.test("changed list: later pages agree with the first while others go on writing", async () => {
  await withPlan(async ({ core, board }) => {
    const point = await pointOf(core, board);
    for (const id of ["s1", "s2", "s3"]) await adds(core, board, SAM, id);
    const first = await agentLists(core, { board, point, count: 2 });
    assertEquals([first.rows.map(({ item }) => item), first.total], [["s3", "s2"], 3]);
    await adds(core, board, SAM, "s4");
    const second = await agentLists(core, { board, point, until: first.point, from: 2, count: 2 });
    assertEquals([second.rows.map(({ item }) => item), second.total], [["s1"], 3]);
    const rest = await agentLists(core, { board, point: first.point });
    assertEquals(
      lines(rest),
      ["person Sam: s4"],
      "what came after the first page is told next time",
    );
  });
});

Deno.test("changed list: a board of another vault is refused as one that was never made", async () => {
  await withPlan(async ({ core, root, vault, board }) => {
    await adds(core, board, SAM, "s1");
    // The second vault is on screen now, and the agent was let into the first alone.
    await core.createVault("Private", join(root, "Documents"));
    const elsewhere = present((await boardInProject(core, "Secret")).board);
    await adds(core, elsewhere, SAM, "s2");
    const refusal = async (
      id: string,
    ) => (await assertRejects(() => agentLists(core, { board: id }, vault), InvalidOperationError));
    const other = await refusal(elsewhere);
    const never = await refusal(newId());
    assertEquals([other.code, other.message], [never.code, never.message]);
    assertStringIncludes(other.message, "no such board");
    // The person asking of one vault is not answered from the other either.
    await assertRejects(
      () => core.runCommand(LIST, { board: elsewhere }, vault),
      Error,
      "no such board",
    );
    assertEquals((await agentLists(core, { board }, vault)).total, 0, "its own board is answered");
  });
});

Deno.test("changed list: a point the board doesn't hold is refused in words an agent reads", async () => {
  await withPlan(async ({ core, board }) => {
    const other = present((await boardInProject(core, "Other")).board);
    await adds(core, other, SAM, "s1");
    const point = await pointOf(core, other);
    await assertRejects(
      () => agentLists(core, { board, point }),
      InvalidOperationError,
      "This board doesn't hold that point.",
    );
  });
});

Deno.test("changed list: hostile input is refused before any board is read", async () => {
  await withPlan(async ({ core, board }) => {
    const point = await pointOf(core, board);
    // Every way to say a board, a point or a page wrongly, then the names every object has.
    const hostile: unknown[] = [
      null,
      [],
      {},
      { board: board.toLowerCase() },
      { board: `${board} ` },
      { board: "<script>alert(1)</script>" },
      { board, point: "now" },
      { board, point: { ...point, heads: [] } },
      { board, until: point },
      { board, point, count: 0 },
      { board, point, count: 201 },
      { board, point, from: -1 },
      { board, point, name: "Sam" },
      ...PROTOTYPE_WORDS.map((word) => ({ board: word })),
      ...PROTOTYPE_WORDS.map((word) => ({ board, point: { ...point, heads: [word] } })),
    ];
    // The person's side and the agent's read the input each, so both are asked.
    await expectPrototypeUntouched(async () => {
      for (const input of hostile) {
        await assertRejects(() => agentLists(core, input), Error, "", JSON.stringify(input));
        await assertRejects(() => core.runCommand(LIST, input), Error, "", JSON.stringify(input));
      }
    });
    assertEquals(
      (await agentLists(core, { board, point })).total,
      0,
      "a good question still works",
    );
  });
});

Deno.test("changed list: fault: an app that quits while it lists refuses, names no folder, and answers when opened again", async () => {
  await withPlan(async ({ core, appState, root, board }) => {
    const point = await pointOf(core, board);
    await adds(core, board, SAM, "s1");
    const asked = assertRejects(() => agentLists(core, { board, point }), InvalidOperationError);
    await core.close();
    const refused = await asked;
    assertEquals(refused.code, "agent.refused");
    assert(!refused.message.includes(root), refused.message);
    const again = await startCore(appState, root);
    try {
      assertEquals(await again.reopenLast(), true);
      assertEquals(lines(await agentLists(again, { board, point })), ["person Sam: s1"]);
    } finally {
      await again.close();
    }
  });
});
