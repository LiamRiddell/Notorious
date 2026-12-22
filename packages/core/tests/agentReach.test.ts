/**
 * @module
 * An agent's reach across the other boards of its scope (ADR-0404 §2, ADR-0435, #1663): the core
 * vouches for an asset only when a block on another board of the scope shows it now, checked
 * against that board's index, and of a live asset's type; whatever is missing, outside the scope,
 * stale, trashed or failing gets no grant, so the server's one refusal answers it.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { Board } from "@notorious/model";
import { BLOCK_DEFINITIONS, defineBlock } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import {
  type IndexHost,
  indexPointsAt,
  MAX_INDEX_CHECKS,
  MAX_PLACES_CHECKED,
  MAX_REACHED_ASSETS,
  pointedAssets,
  reachGrants,
  reachingSender,
  reachLimitRefusal,
  type ReachPlace,
  type ReachSources,
  reachSources,
  withReach,
} from "../src/agentReach.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER_BOARD = "01JB8Q00000000000000000BRE";
const OUTSIDE_BOARD = "01JB8Q00000000000000000BRF";
const DATASET = "01JB8Q6Z3V4K5M6N7P8Q9R0S1A";
const NOWHERE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1C";

/**
 * A run of `commands` on the board.
 */
function run(...commands: unknown[]): Record<string, unknown> {
  return { type: "run", id: 1, board: BOARD, commands };
}

/**
 * A call that points block `id` at `asset`.
 */
function point(id: string, asset: unknown): unknown {
  return { command: "board.block.point", input: { id, asset } };
}

/**
 * Sources over a fixed table: `table` names the places of each asset, `index` the pointers each
 * board's index holds now, `types` the registry's live assets.
 */
function fixed(
  table: Record<string, readonly ReachPlace[]>,
  index: Record<string, string>,
  types: Record<string, string>,
  stored: ReadonlySet<string> = new Set(),
): ReachSources & { readonly opened: string[] } {
  const opened: string[] = [];
  return {
    opened,
    places: (asset) => Promise.resolve(new Map(Object.entries(table)).get(asset) ?? []),
    pointsAt: (place, asset) => {
      opened.push(place.board);
      return Promise.resolve(index[`${place.board}/${place.block}`] === asset);
    },
    typeOf: (asset) => Promise.resolve(new Map(Object.entries(types)).get(asset) ?? null),
    stored: (asset) => stored.has(asset),
  };
}

const SHOWN = fixed(
  { [DATASET]: [{ board: OTHER_BOARD, block: "t9" }] },
  { [`${OTHER_BOARD}/t9`]: DATASET },
  { [DATASET]: "dataset" },
);

Deno.test("agent reach: a point and an add's content name their assets, each once, in order", () => {
  const add = { command: "board.block.add", input: { block: { content: { asset: NOWHERE } } } };
  assertEquals(pointedAssets(run(point("t1", DATASET), add, point("t2", DATASET))), [
    DATASET,
    NOWHERE,
  ]);
  // A picture or a row's file names its asset as `<id>.<extension>` (ADR-0486).
  const image = { command: "board.image.add", input: { image: { asset: `${DATASET}.png` } } };
  const attach = {
    command: "board.table.row.attach",
    input: { files: [{ asset: `${NOWHERE}.pdf` }, { asset: `${DATASET}.png` }] },
  };
  assertEquals(pointedAssets(run(image, attach)), [DATASET, NOWHERE]);
  // Taking a pointer away, another command and an empty run name none.
  assertEquals(pointedAssets(run(point("t1", null))), []);
  assertEquals(pointedAssets(run({ command: "board.block.move", input: { asset: DATASET } })), []);
  assertEquals(pointedAssets(run()), []);
});

Deno.test("agent reach: a run in a transaction, a message that is no run, and hostile shapes name nothing", () => {
  assertEquals(pointedAssets({ ...run(point("t1", DATASET)), transaction: "x" }), []);
  assertEquals(pointedAssets({ type: "read", commands: [point("t1", DATASET)] }), []);
  assertEquals(pointedAssets({ type: "run", commands: { 0: point("t1", DATASET) } }), []);
  for (const value of VALUE_EDGES) assertEquals(pointedAssets(value), []);
  for (const value of VALUE_EDGES) assertEquals(pointedAssets(run(value)), []);
  // An asset id that is a path, a prototype name, an edge of text or a look-alike reads as none.
  const looksAlike = DATASET.replace("0", "О");
  for (const asset of [...PATH_ESCAPES, ...PROTOTYPE_WORDS, ...TEXT_EDGES, looksAlike]) {
    assertEquals(pointedAssets(run(point("t1", asset))), []);
  }
  // A field inherited through a prototype is not the call's own.
  const inherited = Object.create({ command: "board.block.point", input: { asset: DATASET } });
  assertEquals(pointedAssets(run(inherited)), []);
});

Deno.test("agent reach: the assets a run is looked up for stop at the most a run may name", () => {
  const many = Array.from(
    { length: MAX_REACHED_ASSETS * 4 },
    (_, index) => point(`t${index}`, `01JB8Q6Z3V4K5M6N7P8Q9R${String(index).padStart(4, "0")}`),
  );
  assertEquals(pointedAssets(run(...many)).length, MAX_REACHED_ASSETS);
});

/**
 * The id of the `at`th picture of a test, a valid asset id.
 */
function pictureId(at: number): string {
  return `01JB8Q6Z3V4K5M6N7P8Q9R${String(at).padStart(4, "0")}`;
}

/**
 * A call placing the `at`th picture.
 */
function place(at: number, id: string = pictureId(at)): unknown {
  return { command: "board.image.add", input: { image: { asset: `${id}.png` } } };
}

Deno.test("agent reach limit: a run at the most is let through and one over is refused with the limit, the count and what to do", () => {
  const atLimit = Array.from({ length: MAX_REACHED_ASSETS }, (_, at) => place(at));
  assertEquals(reachLimitRefusal(run(...atLimit)), null);
  const over = reachLimitRefusal(run(...atLimit, place(MAX_REACHED_ASSETS)));
  assertEquals(typeof over, "string");
  const words = String(over);
  assertEquals(words.includes(`names ${MAX_REACHED_ASSETS + 1} different`), true);
  assertEquals(words.includes(`at most ${MAX_REACHED_ASSETS}`), true);
  assertEquals(words.includes("more than one call"), true);
  assertEquals(words.includes("nothing was changed"), true);
  // Eleven pictures, the case that was found by use, fit now.
  assertEquals(reachLimitRefusal(run(...Array.from({ length: 11 }, (_, at) => place(at)))), null);
});

Deno.test("agent reach limit: the same picture named many times counts once", () => {
  const same = Array.from({ length: MAX_REACHED_ASSETS * 5 }, () => place(0));
  assertEquals(reachLimitRefusal(run(...same)), null);
  const mixed = [
    ...same,
    ...Array.from({ length: MAX_REACHED_ASSETS - 1 }, (_, at) => place(at + 1)),
  ];
  assertEquals(reachLimitRefusal(run(...mixed)), null);
  assertEquals(reachLimitRefusal(run(...mixed, place(MAX_REACHED_ASSETS + 1))) === null, false);
  // A pointer by its bare id and the same asset as a picture's name are one asset.
  assertEquals(reachLimitRefusal(run(point("t1", pictureId(0)), place(0))), null);
});

Deno.test("agent reach limit: the words read the same whatever the assets are, and never name one", () => {
  const count = MAX_REACHED_ASSETS + 3;
  const shown = Array.from({ length: count }, (_, at) => place(at));
  const nowhere = Array.from({ length: count }, (_, at) => place(at, pictureId(at + 1_000)));
  const outside = [...shown.slice(0, 3), ...nowhere.slice(3)];
  const words = reachLimitRefusal(run(...shown));
  assertEquals(reachLimitRefusal(run(...nowhere)), words);
  assertEquals(reachLimitRefusal(run(...outside)), words);
  for (let at = 0; at < count; at++) {
    assertEquals(String(words).includes(pictureId(at)), false);
  }
  // Nothing in the words depends on a source: it is read from the message alone.
  assertEquals(String(words).includes(OUTSIDE_BOARD), false);
});

Deno.test("agent reach limit: a message that names nothing, or is no run, is never refused", () => {
  assertEquals(reachLimitRefusal(run()), null);
  for (const value of VALUE_EDGES) assertEquals(reachLimitRefusal(value), null);
  const over = Array.from({ length: MAX_REACHED_ASSETS + 1 }, (_, at) => place(at));
  assertEquals(reachLimitRefusal({ ...run(...over), transaction: "x" }), null);
  assertEquals(reachLimitRefusal({ type: "read", commands: over }), null);
  // Names that are no pictures do not count, whatever they are.
  const odd = [...PATH_ESCAPES, ...PROTOTYPE_WORDS, ...TEXT_EDGES].map((word, at) =>
    place(at, word)
  );
  assertEquals(reachLimitRefusal(run(...odd, ...odd, ...odd)), null);
});

Deno.test("agent reach: at the most, pictures stored lately and one from out of reach are vouched one by one", async () => {
  const ids = Array.from({ length: MAX_REACHED_ASSETS }, (_, at) => pictureId(at));
  const types = Object.fromEntries(ids.map((id) => [id, "image"]));
  // The last one is on a board outside the scope, so the table never names it.
  const stored = new Set(ids.slice(0, -1));
  const sources = fixed({}, {}, types, stored);
  const grants = await reachGrants(run(...ids.map((id, at) => place(at, id))), sources);
  assertEquals(grants.map((grant) => grant.asset), ids.slice(0, -1));
  assertEquals(sources.opened, []);
});

Deno.test("agent reach: forged table entries open no more than MAX_INDEX_CHECKS blocks in a run", async () => {
  const ids = Array.from({ length: MAX_REACHED_ASSETS }, (_, at) => pictureId(at));
  const forged = Object.fromEntries(
    ids.map((id) => [
      id,
      Array.from(
        { length: MAX_PLACES_CHECKED },
        (_, at) => ({ board: OTHER_BOARD, block: `b${at}` }),
      ),
    ]),
  );
  const sources = fixed(forged, {}, {});
  assertEquals(await reachGrants(run(...ids.map((id, at) => place(at, id))), sources), []);
  assertEquals(sources.opened.length, MAX_INDEX_CHECKS);
  // An honest run, each picture shown on one board, stays inside the bound.
  const honest = fixed(
    Object.fromEntries(
      ids.slice(0, 20).map((id, at) => [id, [{ board: OTHER_BOARD, block: `b${at}` }]]),
    ),
    Object.fromEntries(ids.slice(0, 20).map((id, at) => [`${OTHER_BOARD}/b${at}`, id])),
    Object.fromEntries(ids.slice(0, 20).map((id) => [id, "image"])),
  );
  const granted = await reachGrants(
    run(...ids.slice(0, 20).map((id, at) => place(at, id))),
    honest,
  );
  assertEquals(granted.length, 20);
});

Deno.test("agent reach: an asset another board of the scope shows now is vouched for with its type", async () => {
  assertEquals(await reachGrants(run(point("t1", DATASET)), SHOWN), [
    { asset: DATASET, type: "dataset" },
  ]);
});

Deno.test("agent reach: nowhere, stale in the table, trashed or of no type: no grant", async () => {
  assertEquals(await reachGrants(run(point("t1", NOWHERE)), SHOWN), []);
  // The table still names a block whose index points elsewhere now: the index decides.
  const stale = fixed({ [DATASET]: [{ board: OTHER_BOARD, block: "t9" }] }, {}, {
    [DATASET]: "dataset",
  });
  assertEquals(await reachGrants(run(point("t1", DATASET)), stale), []);
  // Shown, but the registry holds it trashed or not at all.
  const trashed = fixed({ [DATASET]: [{ board: OTHER_BOARD, block: "t9" }] }, {
    [`${OTHER_BOARD}/t9`]: DATASET,
  }, {});
  assertEquals(await reachGrants(run(point("t1", DATASET)), trashed), []);
});

Deno.test("agent reach: a forged table naming many places opens only a few boards", async () => {
  const places = Array.from({ length: 100 }, (_, index) => ({ board: `b${index}`, block: "t" }));
  const forged = fixed({ [DATASET]: places }, {}, { [DATASET]: "dataset" });
  assertEquals(await reachGrants(run(point("t1", DATASET)), forged), []);
  assertEquals(forged.opened.length, MAX_PLACES_CHECKED);
});

Deno.test("agent reach: a board or a registry that fails gives no grant for that asset and keeps the others", async () => {
  const failing: ReachSources = {
    ...SHOWN,
    pointsAt: (place, asset) =>
      asset === NOWHERE
        ? Promise.reject(new RangeError("board gone"))
        : SHOWN.pointsAt(place, asset),
    places: () => Promise.resolve([{ board: OTHER_BOARD, block: "t9" }]),
  };
  const message = run(point("t1", NOWHERE), point("t2", DATASET));
  assertEquals(await reachGrants(message, failing), [{ asset: DATASET, type: "dataset" }]);
});

Deno.test("agent reach: only the scope's other boards of the vault are looked at, read again at each run", async () => {
  const asked: string[][] = [];
  let scope: "all" | readonly string[] = [BOARD];
  const sources = reachSources({
    board: BOARD,
    scope: () => scope,
    boards: () => [BOARD, OTHER_BOARD, OUTSIDE_BOARD],
    placesOf: (_asset, boards) => {
      asked.push([...boards]);
      return Promise.resolve([]);
    },
    asset: () => Promise.resolve({ type: "dataset", trashed: true }),
    stored: () => false,
    host: {
      use: () => () => {},
      open: () => Promise.reject(new RangeError("never opened")),
      connect: () => {
        throw new RangeError("never connected");
      },
      person: () => "Sam",
      own: () => {},
    },
  });
  // A scope of its own board only looks nowhere at all, so an asset outside costs nothing.
  assertEquals(await sources.places(DATASET), []);
  assertEquals(asked, []);
  scope = [BOARD, OTHER_BOARD, "01JB8Q00000000000000000ZZZ"];
  await sources.places(DATASET);
  scope = "all";
  await sources.places(DATASET);
  assertEquals(asked, [[OTHER_BOARD], [OTHER_BOARD, OUTSIDE_BOARD]]);
  // A trashed asset has no type to vouch for.
  assertEquals(await sources.typeOf(DATASET), null);
});

Deno.test("agent reach: the grants replace nothing the agent could send, and none leaves the run as it was", () => {
  const message = run(point("t1", DATASET));
  assertEquals(withReach(message, []), message);
  assertEquals(withReach(message, [{ asset: DATASET, type: "dataset" }]), {
    ...message,
    grants: [{ asset: DATASET, type: "dataset" }],
  });
});

Deno.test("agent reach: messages keep their order while a run waits for its reach", async () => {
  const sent: unknown[] = [];
  let open = () => {};
  const slow: ReachSources = {
    ...SHOWN,
    places: (asset) => new Promise((resolve) => (open = () => resolve(SHOWN.places(asset)))),
  };
  const send = reachingSender((message) => sent.push(message), slow);
  send({ type: "presence", id: 1 });
  send(run(point("t1", DATASET)));
  send({ type: "presence", id: 2 });
  // The first went straight on; the run and everything after it wait for the reach.
  assertEquals(sent.length, 1);
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  assertEquals(sent.length, 1);
  open();
  await tick();
  assertEquals(sent.length, 3);
  assertEquals(sent[1], {
    ...run(point("t1", DATASET)),
    grants: [{ asset: DATASET, type: "dataset" }],
  });
  assertEquals(sent[2], { type: "presence", id: 2 });
  // Once nothing waits, a message goes straight on again.
  send({ type: "presence", id: 3 });
  assertEquals(sent.length, 4);
});

/**
 * A stand-in for the table, as the tables plugin's model part joins it: a note's rules, pointing
 * at a dataset.
 */
const POINTING = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "table",
  fields: { ...BLOCK_DEFINITIONS.note.fields, content: ["dataset"] },
});
joinModelParts([{
  plugin: "tables",
  release: "0.15.0",
  version: 1,
  blockKinds: ["table"],
  commands: { names: [], prefixes: [] },
  kinds: [POINTING],
  migrations: [],
}]);

/**
 * A server holding the agent's board and another board, where a person's table on the other board
 * already shows the dataset, and a client of the agent's board joined as `kind`.
 */
async function twoBoards() {
  // One server holds both boards; each client joins one board as a person or an agent.
  const server = new CollaborationServer();
  server.openBoard(BOARD, Board.create());
  server.openBoard(OTHER_BOARD, Board.create());
  const join = async (board: string, kind: "person" | "agent") => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    await client.hello({ kind, name: kind === "person" ? "Sam" : "Agent 1" });
    await client.subscribe(board);
    return client;
  };
  // The person's table on the other board shows the dataset, made and pointed in one vouched run.
  const person = await join(OTHER_BOARD, "person");
  const table = { kind: "table", x: 0, y: 0, w: 400, h: 200 };
  await person.run(
    OTHER_BOARD,
    [
      { command: "board.block.add", input: { block: { id: "t9", ...table } } },
      { command: "board.block.point", input: { id: "t9", asset: DATASET } },
    ],
    null,
    null,
    null,
    [{ asset: DATASET, type: "dataset" }],
  );
  // The core reads the other board's index through a fresh connection to the same server.
  const host: IndexHost = {
    use: () => () => {},
    open: () => Promise.resolve(),
    connect: () => {
      const [serverEnd, clientEnd] = inProcessPair();
      server.connect(serverEnd);
      return clientEnd;
    },
    person: () => "Sam",
    own: () => {},
  };
  return { server, join, host, table };
}

Deno.test("agent reach through the server: a table on another board of the scope lets the agent point at its dataset; outside the scope, or nowhere, is refused in one sentence", async () => {
  const { server, join, host, table } = await twoBoards();
  try {
    const answers: unknown[] = [];
    // The agent's connection: what it sends goes through the core's reach, then to the server.
    const reachOf = async (scope: readonly string[], id: string) => {
      const agent = await join(BOARD, "agent");
      await agent.run(BOARD, [
        { command: "board.block.add", input: { block: { id, ...table } } },
      ]);
      const sources = reachSources({
        board: BOARD,
        scope: () => scope,
        boards: () => [BOARD, OTHER_BOARD],
        placesOf: (asset, boards) =>
          Promise.resolve(
            asset === DATASET && boards.has(OTHER_BOARD)
              ? [{ board: OTHER_BOARD, block: "t9" }]
              : [],
          ),
        asset: (asset) =>
          Promise.resolve(asset === DATASET ? { type: "dataset", trashed: false } : null),
        stored: () => false,
        host,
      });
      return { agent, sources };
    };
    const pointRun = async (scope: readonly string[], asset: string) => {
      const id = `t${answers.length + 1}`;
      const { agent, sources } = await reachOf(scope, id);
      const grants = await reachGrants(run(point(id, asset)), sources);
      const reply = await agent.run(
        BOARD,
        [{
          command: "board.block.point",
          input: { id, asset },
        }],
        null,
        null,
        null,
        grants,
      );
      answers.push(reply);
      agent.close();
      return reply;
    };
    // Refused first: once a table here points at it, the board's own rule allows it to anyone.
    const outside = await pointRun([BOARD], DATASET);
    const nowhere = await pointRun([BOARD, OTHER_BOARD], NOWHERE);
    const told = (reply: unknown) => {
      const value = Object(reply);
      return { type: value.type, code: value.code, message: value.message };
    };
    assertEquals(told(outside).code, "not_allowed");
    // Outside the scope and nowhere at all read the same, so the refusal says nothing of it.
    assertEquals(told(outside), told(nowhere));
    assertEquals((await pointRun([BOARD, OTHER_BOARD], DATASET)).type, "done");
  } finally {
    server.close();
  }
});

Deno.test("agent reach: a board that fails to open lets its hold go, and the run gets no grant", async () => {
  // A host whose board will not open, counting the holds it gives out.
  let held = 0;
  const host: IndexHost = {
    use: () => {
      held++;
      return () => held--;
    },
    open: () => Promise.reject(new RangeError("the board's worker stopped")),
    connect: () => {
      throw new RangeError("never connected");
    },
    person: () => "Sam",
    own: () => {},
  };
  await assertRejects(() => indexPointsAt(host, { board: OTHER_BOARD, block: "t9" }, DATASET));
  assertEquals(held, 0);
  // Through the reach, the same failure is logged and the asset gets no grant.
  const sources = reachSources({
    board: BOARD,
    scope: () => "all",
    boards: () => [BOARD, OTHER_BOARD],
    placesOf: () => Promise.resolve([{ board: OTHER_BOARD, block: "t9" }]),
    asset: () => Promise.resolve({ type: "dataset", trashed: false }),
    stored: () => false,
    host,
  });
  assertEquals(await reachGrants(run(point("t1", DATASET)), sources), []);
  assertEquals(held, 0);
});

Deno.test("agent reach: an asset the core stored lately is vouched for though no block of the scope shows it yet (ADR-0486)", async () => {
  const picture = "01JB8Q6Z3V4K5M6N7P8Q9R0S1D";
  const sources = fixed({}, {}, { [picture]: "image/png" }, new Set([picture]));
  const message = run({
    command: "board.image.add",
    input: { image: { asset: `${picture}.png`, width: 4, height: 3 } },
  });
  assertEquals(await reachGrants(message, sources), [{ asset: picture, type: "image/png" }]);
  // One it did not store, shown nowhere, gets none; neither does one stored that is now trashed.
  const other = run({
    command: "board.image.add",
    input: { image: { asset: `${NOWHERE}.png`, width: 4, height: 3 } },
  });
  assertEquals(await reachGrants(other, sources), []);
  const gone = fixed({}, {}, {}, new Set([picture]));
  assertEquals(await reachGrants(message, gone), []);
});
