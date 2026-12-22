/**
 * @module
 * Board links through the tools agents call (ADR-0072, #416), with the gateway in front of a
 * collaboration server as the core runs them: a card added and read with its target resolved
 * against the vault, re-pointed and undone in one step, and every refusal by name: `bad_block`
 * naming the field for a target that is no id, `no_board` for a board the vault does not hold,
 * and `self_link` for the board the card is on. Two writers re-pointing one card at once agree,
 * and a card pasted from another vault reads `missing`. An agent limited to some boards (#419)
 * links only inside them, refused `not_allowed` before the vault is asked, and reads a card
 * pointing outside them as `hidden`, with no name, no project and no sign the vault holds it.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board, type VaultBoard, vaultBoardsOf } from "@notorious/model";
import { AgentSession, McpGateway, type Scope } from "@notorious/mcp-gateway";
import { ownField } from "@notorious/validation";
import { inProcessConnect } from "../src/agents.ts";
import { CONNECTORS_REGISTRY } from "#connectors-registry";
import { vaultBoardsFromTree } from "../src/vaultBoards.ts";

const HOME = "01JB8Q00000000000000000HME";
const BUDGET = "01JB8Q00000000000000000BGT";
const FLIGHTS = "01JB8Q00000000000000000FTS";
const ELSEWHERE = "01JB8Q00000000000000000XYZ";
const TRIPS = "01JB8Q00000000000000000TRP";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The vault the tests start in: Home and Budget in the Plans project, Trips at the top, and
 * Flights in Recently deleted.
 */
const VAULT: readonly ({ readonly id: string } & VaultBoard)[] = [
  { id: HOME, name: "Home", project: "Plans", deleted: false },
  { id: BUDGET, name: "Budget", project: "Plans", deleted: false },
  { id: TRIPS, name: "Trips", project: null, deleted: false },
  { id: FLIGHTS, name: "Flights", project: null, deleted: true },
];

/**
 * A server with the Home and Budget boards open, the vault holding them, and two agent sessions
 * on a gateway in front of it. `remove` puts a board of the vault in Recently deleted, `session`
 * makes another agent session with a scope of its own, and `made` is what the vault command
 * `vault_board_create` made (the boards it makes join the vault).
 */
function setUp() {
  // The connectors plugin's reads, as the app's board worker and gateway hold them (ADR-0394).
  const server = new CollaborationServer({ registry: CONNECTORS_REGISTRY });
  server.openBoard(HOME, Board.create());
  server.openBoard(BUDGET, Board.create());
  // The vault the gateway asks, which a test may change while the boards stay open.
  let boards = [...VAULT];
  const remove = (id: string) => {
    boards = boards.map((board) => board.id === id ? { ...board, deleted: true } : board);
  };
  const made: string[] = [];
  const gateway = new McpGateway({
    registry: CONNECTORS_REGISTRY,
    boards: {
      list: () => [{ id: HOME, name: "Home" }, { id: BUDGET, name: "Budget" }],
      vaultBoards: () => vaultBoardsOf(boards),
    },
    connect: inProcessConnect(server),
    // The core would make the board and answer its document id; the vault then holds it.
    vault: (_command, input) => {
      const id = `01JB8Q${"0".repeat(18)}M${made.length}`;
      made.push(id);
      const name = isRecord(input) && typeof input["name"] === "string" ? input["name"] : "New";
      boards = [...boards, { id, name, project: "Plans", deleted: false }];
      server.openBoard(id, Board.create());
      return Promise.resolve({ board: id });
    },
  });
  // Each agent session has the scope given, the whole vault unless a test limits it.
  const session = (name: string, scope: Scope = { readOnly: false, boards: "all" }) => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name } } };
    const opened = gateway.initialize({ scope }, start).session;
    assert(opened instanceof AgentSession);
    gateway.attach(opened, () => {});
    return opened;
  };
  return {
    server,
    gateway,
    remove,
    made,
    session,
    first: session("Research"),
    second: session("Planner"),
  };
}

/**
 * Each call's request id, used once in a session.
 */
let nextId = 10;

/**
 * Calls a tool and answers its structured content, and whether it was refused.
 */
async function call(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly refused: boolean; readonly content: Record<string, unknown> }> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = isRecord(result) ? result["structuredContent"] : undefined;
  return {
    refused: isRecord(result) && result["isError"] === true,
    content: isRecord(content) ? content : {},
  };
}

/**
 * The input that adds a board link `id` on the board to `target`.
 */
function addLink(board: string, id: string, target: unknown): Record<string, unknown> {
  return { board, block: { id, kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target } };
}

/**
 * The code and message of a refusal.
 */
function refusal(result: { readonly content: Record<string, unknown> }): [unknown, unknown] {
  return [result.content["code"], result.content["message"]];
}

/**
 * The fields of the first block a read answers that say where its link leads.
 */
function linkOf(content: Record<string, unknown>): unknown[] {
  const blocks = content["blocks"];
  const first: unknown = Array.isArray(blocks) ? blocks[0] : undefined;
  return ["target", "targetName", "targetProject", "targetState"].map((field) =>
    ownField(first, field)
  );
}

Deno.test("board link agents: a card is added, read with its board and re-pointed", async () => {
  const { server, gateway, remove, first } = setUp();
  try {
    const added = await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    assertEquals(added.refused, false);
    const read = await call(gateway, first, "board_block_read", { board: HOME, ids: ["l1"] });
    assertEquals(linkOf(read.content), [BUDGET, "Budget", "Plans", "ok"]);
    const moved = await call(gateway, first, "board_link_retarget", {
      board: HOME,
      block: "l1",
      target: TRIPS,
      note: "the trip moved",
    });
    assertEquals(moved.refused, false);
    const after = await call(gateway, first, "board_block_read", { board: HOME, ids: ["l1"] });
    assertEquals(linkOf(after.content), [TRIPS, "Trips", null, "ok"]);
    // The board is deleted meanwhile: the card says so, by the name it had.
    remove(TRIPS);
    const gone = await call(gateway, first, "board_block_read", { board: HOME, ids: ["l1"] });
    assertEquals(linkOf(gone.content), [TRIPS, "Trips", null, "deleted"]);
    // One undo points it back.
    await call(gateway, first, "board_history_undo", { board: HOME });
    assertEquals(server.board(HOME)?.board.block("l1")?.target, BUDGET);
    await call(gateway, first, "board_history_redo", { board: HOME });
    assertEquals(server.board(HOME)?.board.block("l1")?.target, TRIPS);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: a target that is no id is refused by its path", async () => {
  const { server, gateway, first } = setUp();
  try {
    // One card to re-point, then every bad target on adding a card and on re-pointing it.
    await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    const targets = [
      ...PROTOTYPE_WORDS,
      BUDGET.slice(1),
      `${BUDGET}0`,
      BUDGET.toLowerCase(),
      "01JB8Q00000000000000000BGТ",
    ];
    await expectPrototypeUntouched(async () => {
      for (const target of targets) {
        const added = await call(gateway, first, "board_block_add", addLink(HOME, "l2", target));
        assertEquals(added.content["code"], "bad_block", target);
        assert(String(added.content["message"]).startsWith("arguments.block.target:"), target);
        const moved = await call(gateway, first, "board_link_retarget", {
          board: HOME,
          block: "l1",
          target,
        });
        assertEquals(moved.content["code"], "bad_block", target);
        assert(String(moved.content["message"]).startsWith("arguments.target:"), target);
      }
    });
    assertEquals(server.board(HOME)?.board.block("l1")?.target, BUDGET);
    assertEquals(server.board(HOME)?.board.hasBlock("l2"), false);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: a board the vault does not hold, or this one, is refused", async () => {
  const { server, gateway, first } = setUp();
  try {
    assertEquals(
      refusal(await call(gateway, first, "board_block_add", addLink(HOME, "l1", ELSEWHERE))),
      ["no_board", `the vault you work in holds no board ${ELSEWHERE}`],
    );
    // A board in Recently deleted is not a board to link to until it is restored.
    assertEquals(
      refusal(await call(gateway, first, "board_block_add", addLink(HOME, "l1", FLIGHTS))),
      ["no_board", `the vault you work in holds no board ${FLIGHTS}`],
    );
    assertEquals(
      refusal(await call(gateway, first, "board_block_add", addLink(HOME, "l1", HOME))),
      ["self_link", "command 1: block.target: a board link cannot point at its own board"],
    );
    const batch = await call(gateway, first, "board_batch", {
      board: HOME,
      commands: [{
        command: "board.block.add",
        input: { block: addLink(HOME, "l1", ELSEWHERE)["block"] },
      }],
    });
    assertEquals(batch.content["code"], "no_board");
    await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    const self = await call(gateway, first, "board_link_retarget", {
      board: HOME,
      block: "l1",
      target: HOME,
    });
    assertEquals(self.content["code"], "self_link");
    assertEquals(server.board(HOME)?.board.block("l1")?.target, BUDGET);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: two writers re-pointing one card at once agree", async () => {
  const { server, gateway, first, second } = setUp();
  try {
    await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    const [one, two] = await Promise.all([
      call(gateway, first, "board_link_retarget", { board: HOME, block: "l1", target: TRIPS }),
      call(gateway, second, "board_link_retarget", { board: HOME, block: "l1", target: BUDGET }),
    ]);
    // The first edit holds the card while its writer works, so the second is refused by the
    // lock rule rather than lost, and both writers read the one board the card points at.
    assertEquals([one.refused, two.refused], [false, true]);
    assertEquals(two.content["code"], "locked");
    const seen = await Promise.all(
      [first, second].map(async (session) =>
        linkOf((await call(gateway, session, "board_block_read", { board: HOME })).content)
      ),
    );
    assertEquals(seen[0], seen[1]);
    assertEquals(seen[0]?.[0], server.board(HOME)?.board.block("l1")?.target);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: a card pasted from another vault reads missing", async () => {
  const { server, gateway, first } = setUp();
  try {
    await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    const copy = await call(gateway, first, "board_blocks_copy", { board: HOME, ids: ["l1"] });
    const fragment = copy.content["fragment"];
    // The fragment travels to a vault that holds no Budget: it names a board by id only.
    const blocks = ownField(fragment, "blocks");
    const block: unknown = Array.isArray(blocks) ? blocks[0] : undefined;
    const foreign = {
      ...(isRecord(fragment) ? fragment : {}),
      blocks: [{ ...(isRecord(block) ? block : {}), target: ELSEWHERE }],
    };
    const pasted = await call(gateway, first, "board_blocks_paste", {
      board: BUDGET,
      fragment: foreign,
    });
    assertEquals(pasted.refused, false);
    const read = await call(gateway, first, "board_block_read", { board: BUDGET });
    assertEquals(linkOf(read.content), [ELSEWHERE, undefined, undefined, "missing"]);
    // A paste of the card onto its own board is kept, and reads self.
    const back = await call(gateway, first, "board_blocks_paste", { board: BUDGET, fragment });
    assertEquals(back.refused, false);
    const pastedHere = await call(gateway, first, "board_block_read", { board: BUDGET });
    const states = ownField(pastedHere.content, "blocks");
    const shown = Array.isArray(states) ? states.map((item) => ownField(item, "targetState")) : [];
    assertEquals(shown.toSorted(), ["missing", "self"]);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: the vault's boards come from its tree and Recently deleted", () => {
  // Plans holds Budget, Home is at the top; Trips was removed with Flights in it, and an older
  // Home in a removal is the tree's Home now.
  const vault = vaultBoardsFromTree(
    [
      { id: "1@1", kind: "project", name: "Plans", parent: null, index: 0, documentId: null },
      { id: "2@1", kind: "board", name: "Budget", parent: "1@1", index: 0, documentId: BUDGET },
      { id: "3@1", kind: "board", name: "Home", parent: null, index: 1, documentId: HOME },
    ],
    [{
      id: "r1",
      removedAt: "2026-10-07T10:00:00.000Z",
      kind: "project",
      name: "Trips",
      parent: null,
      entries: [
        { key: "4@1", kind: "project", name: "Trips", parent: null, documentId: null },
        { key: "5@1", kind: "board", name: "Flights", parent: "4@1", documentId: FLIGHTS },
      ],
    }, {
      id: "r2",
      removedAt: "2026-10-07T09:00:00.000Z",
      kind: "board",
      name: "Old home",
      parent: "1@1",
      entries: [{ key: "6@1", kind: "board", name: "Old home", parent: null, documentId: HOME }],
    }],
  );
  assertEquals(vault.board(BUDGET), { name: "Budget", project: "Plans", deleted: false });
  assertEquals(vault.board(HOME), { name: "Home", project: null, deleted: false });
  assertEquals(vault.board(FLIGHTS), { name: "Flights", project: "Trips", deleted: true });
  for (const word of PROTOTYPE_WORDS) assertEquals(vault.board(word), undefined, word);
});

/**
 * The scope of an agent limited to the boards `ids`, able to write.
 */
function limitedTo(...ids: string[]): Scope {
  return { readOnly: false, boards: ids };
}

/**
 * Every field of a read's answer that could name a board, as one text: the answer itself.
 */
function everything(result: { readonly content: Record<string, unknown> }): string {
  return JSON.stringify(result.content);
}

/**
 * What the blocks of a read say of where their links lead, by block id: the target, name, project
 * and state fields, with "-" for a field the answer leaves out.
 */
function linksOf(content: Record<string, unknown>): Record<string, unknown[]> {
  const blocks = content["blocks"];
  const found: Record<string, unknown[]> = {};
  for (const block of Array.isArray(blocks) ? blocks : []) {
    const record = isRecord(block) ? block : {};
    found[String(record["id"])] = ["target", "targetName", "targetProject", "targetState"].map(
      (field) => Object.hasOwn(record, field) ? record[field] : "-",
    );
  }
  return found;
}

/**
 * The state each block of a read says its link is in, in block order.
 */
function statesOf(content: Record<string, unknown>): unknown[] {
  const blocks = content["blocks"];
  return Array.isArray(blocks) ? blocks.map((item) => ownField(item, "targetState")) : [];
}

/**
 * The refusals an agent gets for linking to `target` three ways on Home: adding a card, pointing
 * card l1 at it, and adding a card inside a batch.
 */
async function refusalsToLink(
  gateway: McpGateway,
  session: AgentSession,
  target: string,
): Promise<[unknown, unknown][]> {
  const added = await call(gateway, session, "board_block_add", addLink(HOME, "l2", target));
  const moved = await call(gateway, session, "board_link_retarget", {
    board: HOME,
    block: "l1",
    target,
  });
  const input = { block: addLink(HOME, "l2", target)["block"] };
  const batch = await call(gateway, session, "board_batch", {
    board: HOME,
    commands: [{ command: "board.block.add", input }],
  });
  return [added, moved, batch].map(refusal);
}

Deno.test("board link agents: an agent limited to some boards links only inside them", async () => {
  const { server, gateway, first, session } = setUp();
  try {
    const limited = session("Scoped", limitedTo(HOME, BUDGET));
    // Inside its boards, a link works as it does for any agent.
    const inside = await call(gateway, limited, "board_block_add", addLink(HOME, "l1", BUDGET));
    assertEquals(inside.refused, false);
    // Outside: a board of the vault, one in Recently deleted and one the vault does not hold are
    // refused the same way, so a link is never a way to learn whether a board exists.
    for (const target of [TRIPS, FLIGHTS, ELSEWHERE]) {
      const wanted: [unknown, unknown] = ["not_allowed", `you may not use board ${target}`];
      const refusals = await refusalsToLink(gateway, limited, target);
      assertEquals(refusals, [wanted, wanted, wanted], target);
    }
    assertEquals(server.board(HOME)?.board.block("l1")?.target, BUDGET);
    assertEquals(server.board(HOME)?.board.hasBlock("l2"), false);
    // An agent with the whole vault is told the honest reason for a board the vault lacks.
    assertEquals(
      refusal(await call(gateway, first, "board_block_add", addLink(HOME, "l2", ELSEWHERE))),
      ["no_board", `the vault you work in holds no board ${ELSEWHERE}`],
    );
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: a prototype word or look-alike target is a bad block, not a leak", async () => {
  const { server, gateway, session } = setUp();
  try {
    const limited = session("Scoped", limitedTo(HOME));
    const lookAlike = "01JB8Q00000000000000000HМE";
    await expectPrototypeUntouched(async () => {
      for (const target of [...PROTOTYPE_WORDS, `${HOME}0`, lookAlike]) {
        const added = await call(gateway, limited, "board_block_add", addLink(HOME, "l1", target));
        assertEquals(added.content["code"], "bad_block", target);
      }
    });
    assertEquals(server.board(HOME)?.board.hasBlock("l1"), false);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: a card pointing outside the scope reads hidden with no name", async () => {
  const { server, gateway, first, session } = setUp();
  try {
    // An agent with the whole vault links Home to Budget (in Plans) and Trips.
    await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    await call(gateway, first, "board_block_add", addLink(HOME, "l2", TRIPS));
    // A card pasted from another vault points at a board this one does not hold.
    const copy = await call(gateway, first, "board_blocks_copy", { board: HOME, ids: ["l1"] });
    const fragment = copy.content["fragment"];
    const blocks = ownField(fragment, "blocks");
    const block: unknown = Array.isArray(blocks) ? blocks[0] : undefined;
    const foreign = {
      ...(isRecord(fragment) ? fragment : {}),
      blocks: [{ ...(isRecord(block) ? block : {}), target: ELSEWHERE }],
    };
    await call(gateway, first, "board_blocks_paste", { board: HOME, fragment: foreign });
    const limited = session("Scoped", limitedTo(HOME));
    const read = await call(gateway, limited, "board_block_read", { board: HOME });
    // The id stays, as it is on the board, and the state is hidden for all three, a board the
    // vault holds and one it does not alike; nothing else of the board is said.
    const links = Object.values(linksOf(read.content));
    assertEquals(links.length, 3);
    assertEquals(links.map((link) => link.slice(1)), Array(3).fill(["-", "-", "hidden"]));
    assertEquals(links.map((link) => link[0]).toSorted(), [BUDGET, TRIPS, ELSEWHERE]);
    for (const secret of ["Budget", "Plans", "Trips"]) {
      assertEquals(everything(read).includes(secret), false, secret);
    }
    // Reading by ids is the same answer, and so are the graph read and a copy of the cards.
    const byId = await call(gateway, limited, "board_block_read", { board: HOME, ids: ["l1"] });
    assertEquals(linkOf(byId.content), [BUDGET, undefined, undefined, "hidden"]);
    for (
      const [name, args] of [
        ["board_graph_read", { board: HOME }],
        ["board_blocks_copy", { board: HOME, ids: ["l1", "l2"] }],
      ] as const
    ) {
      const other = await call(gateway, limited, name, args);
      for (const secret of ["Budget", "Plans", "Trips"]) {
        assertEquals(everything(other).includes(secret), false, `${name} ${secret}`);
      }
    }
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: the same card reads alike for a person's scope and an agent's", async () => {
  const { server, gateway, first, session } = setUp();
  try {
    await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    await call(gateway, first, "board_block_add", addLink(HOME, "l2", TRIPS));
    // An agent allowed both boards reads what the unlimited reader does; one allowed Home alone
    // reads the same ids and nothing of the boards it may not use.
    const whole = await call(gateway, first, "board_block_read", { board: HOME });
    const both = await call(
      gateway,
      session("Both", limitedTo(HOME, BUDGET, TRIPS)),
      "board_block_read",
      { board: HOME },
    );
    assertEquals(linksOf(both.content), linksOf(whole.content));
    assertEquals(linksOf(whole.content), {
      l1: [BUDGET, "Budget", "Plans", "ok"],
      l2: [TRIPS, "Trips", null, "ok"],
    });
    const homeOnly = await call(
      gateway,
      session("Home only", limitedTo(HOME)),
      "board_block_read",
      { board: HOME },
    );
    const ids = (content: Record<string, unknown>) => Object.keys(linksOf(content));
    assertEquals(ids(homeOnly.content), ids(whole.content));
    assertEquals(statesOf(homeOnly.content), ["hidden", "hidden"]);
    // Letting the agent go on reading widens nothing: the scope is checked on every read.
    assertEquals(
      statesOf((await call(gateway, first, "board_block_read", { board: HOME })).content),
      [
        "ok",
        "ok",
      ],
    );
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: the board's own card reads self for a limited agent", async () => {
  const { server, gateway, first, session } = setUp();
  try {
    await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    // A paste may carry a card to its own board, which reads self whatever the scope.
    const copy = await call(gateway, first, "board_blocks_copy", { board: HOME, ids: ["l1"] });
    await call(gateway, first, "board_blocks_paste", {
      board: BUDGET,
      fragment: copy.content["fragment"],
    });
    const budgetOnly = session("Budget only", limitedTo(BUDGET));
    const own = await call(gateway, budgetOnly, "board_block_read", { board: BUDGET });
    assertEquals(statesOf(own.content), ["self"]);
    // The card on Home, read by an agent allowed Budget and Home, is a board it may use.
    const both = session("Both", limitedTo(HOME, BUDGET));
    assertEquals(
      linkOf((await call(gateway, both, "board_block_read", { board: HOME, ids: ["l1"] })).content),
      [BUDGET, "Budget", "Plans", "ok"],
    );
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: a read-only agent cannot link and reads the same hidden card", async () => {
  const { server, gateway, first, session } = setUp();
  try {
    await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    const watcher = session("Watcher", { readOnly: true, boards: [HOME] });
    for (const target of [BUDGET, TRIPS]) {
      assertEquals(
        refusal(await call(gateway, watcher, "board_block_add", addLink(HOME, "l2", target))),
        ["not_allowed", "this agent may only read"],
      );
      const moved = await call(gateway, watcher, "board_link_retarget", {
        board: HOME,
        block: "l1",
        target,
      });
      assertEquals(refusal(moved), ["not_allowed", "this agent may only read"]);
    }
    const read = await call(gateway, watcher, "board_block_read", { board: HOME });
    assertEquals(linkOf(read.content), [BUDGET, undefined, undefined, "hidden"]);
    assertEquals(server.board(HOME)?.board.block("l1")?.target, BUDGET);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: a card another writer holds is refused by the lock rule", async () => {
  const { server, gateway, first, session } = setUp();
  try {
    await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    const locked = await call(gateway, first, "board_lock_acquire", {
      board: HOME,
      blocks: ["l1"],
    });
    assertEquals(locked.refused, false);
    const limited = session("Scoped", limitedTo(HOME, BUDGET, TRIPS));
    // Inside its scope the lock rule refuses; outside it the scope rule does, and says no more.
    const held = await call(gateway, limited, "board_link_retarget", {
      board: HOME,
      block: "l1",
      target: TRIPS,
    });
    assertEquals(held.content["code"], "locked");
    const outside = await call(gateway, limited, "board_link_retarget", {
      board: HOME,
      block: "l1",
      target: FLIGHTS,
    });
    assertEquals(outside.content["code"], "not_allowed");
    assertEquals(server.board(HOME)?.board.block("l1")?.target, BUDGET);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: a disconnect mid-retarget with a lock held leaves one target and no lock", async () => {
  const { server, gateway, first, second } = setUp();
  try {
    await call(gateway, first, "board_block_add", addLink(HOME, "l1", BUDGET));
    await call(gateway, first, "board_lock_acquire", { board: HOME, blocks: ["l1"] });
    // The holder re-points the card and drops in the same moment.
    const retarget = call(gateway, first, "board_link_retarget", {
      board: HOME,
      block: "l1",
      target: TRIPS,
    });
    const closing = gateway.close(first);
    await Promise.allSettled([retarget, closing]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The card points at one board, never a mixture, and the dead session's lock is gone.
    const target = server.board(HOME)?.board.block("l1")?.target;
    assert(target === BUDGET || target === TRIPS, String(target));
    const moved = await call(gateway, second, "board_link_retarget", {
      board: HOME,
      block: "l1",
      target: BUDGET,
    });
    assertEquals(moved.refused, false, JSON.stringify(moved.content));
    assertEquals(server.board(HOME)?.board.block("l1")?.target, BUDGET);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("board link agents: a new sub board is for an agent with the whole vault", async () => {
  const { server, gateway, made, first, session } = setUp();
  try {
    // The whole-vault agent makes the board, then links to it.
    const create = { name: "Sub", parent: "1@1" };
    const created = await call(gateway, first, "vault_board_create", create);
    assertEquals(created.refused, false, JSON.stringify(created.content));
    const [board] = made;
    assert(board !== undefined);
    const linked = await call(gateway, first, "board_block_add", addLink(HOME, "l1", board));
    assertEquals(linked.refused, false, JSON.stringify(linked.content));
    // The agent limited to some boards is refused the first step, and cannot link to the board
    // the other made, which is outside its scope.
    const limited = session("Scoped", limitedTo(HOME));
    const refused = await call(gateway, limited, "vault_board_create", create);
    assertEquals(refused.content["code"], "not_allowed");
    assertEquals(made.length, 1);
    const toNew = await call(gateway, limited, "board_block_add", addLink(HOME, "l2", board));
    assertEquals(toNew.content["code"], "not_allowed");
    // Following a link is a read of target, then of that board; no view command is offered.
    const tools = await gateway.handle(limited, {
      kind: "request",
      request: { id: nextId++, method: "tools/list", params: {} },
    });
    const listed = tools !== null && "result" in tools ? JSON.stringify(tools.result) : "";
    for (const name of ["app_board_open_link", "app_board_back", "vault_board_create"]) {
      assertEquals(listed.includes(`"${name}"`), false, name);
    }
    const wide = await gateway.handle(first, {
      kind: "request",
      request: { id: nextId++, method: "tools/list", params: {} },
    });
    const wideList = wide !== null && "result" in wide ? JSON.stringify(wide.result) : "";
    assertEquals(wideList.includes(`"vault_board_create"`), true);
    assertEquals(wideList.includes(`"app_board_open_link"`), false);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});
