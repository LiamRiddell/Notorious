/**
 * @module
 * The page's copy of a board agrees with the core's after every step (parity_08): a core composed
 * as the app composes it, and pages that draw only from the bridge's events, as the canvas does.
 * Each step of the sequence the parity pass took (two stickies joined by a line, grouped, a pen
 * stroke, undo) is followed by a check that every page's blocks and lines are the core's and the
 * board actor's. An undo sent while a drag's run is still on its way, an undo while an agent edits,
 * an agent that disconnects holding a lock, and two pages on one vault, one of them hidden, each
 * end with every copy agreeing.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, composeWorkerEntries, PageBridge } from "@notorious/core";
import { BOARD_PATCH, BOARD_SNAPSHOT, type CommandCall } from "@notorious/protocol";
import { ask } from "@notorious/core/testing";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

// The board-reading workers start from the app's entries, which join every plugin's model part.
composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * What a copy of the board holds, compared: each block's id with its parent and place, and each
 * line's id with its ends, sorted.
 */
interface Held {
  readonly blocks: readonly string[];
  readonly lines: readonly string[];
}

/**
 * A block as compared: its id, its parent and its place.
 */
function blockKey(block: { id: string; parent: string | null; x: number; y: number }): string {
  return `${block.id} in ${block.parent ?? "board"} at ${block.x},${block.y}`;
}

/**
 * A page that draws only from the events its bridge sends, as the canvas does: the snapshot, then
 * each patch. It asks for events in a loop from its own cursor, as the page's bridge does.
 */
class MirrorPage {
  readonly #bridge: PageBridge;
  readonly #topic: string;
  readonly #blocks = new Map<string, string>();
  readonly #lines = new Map<string, string>();
  #running = true;
  #loop: Promise<void> = Promise.resolve();

  constructor(bridge: PageBridge, board: string) {
    this.#bridge = bridge;
    this.#topic = `board/${board}`;
  }

  /**
   * Follows the board, as the page does when it opens it, and starts asking for events.
   */
  async open(): Promise<void> {
    const start = await this.#bridge.next(-1);
    const reply = await this.#bridge.receive({
      type: "subscribe",
      id: Math.floor(Math.random() * 1e9),
      topic: this.#topic,
      after: null,
    });
    assert(reply.ok, "the board is followed");
    this.#loop = this.#pump(start.cursor);
  }

  async #pump(from: number): Promise<void> {
    let cursor = from;
    while (this.#running) {
      const answer = await this.#bridge.next(cursor);
      cursor = answer.cursor;
      for (const event of answer.events) {
        if (event.topic === this.#topic) this.#take(event.name, event.data);
      }
    }
  }

  #take(name: string, data: unknown): void {
    if (name === "board.snapshot") {
      const snapshot = BOARD_SNAPSHOT.read(data, "data");
      this.#blocks.clear();
      this.#lines.clear();
      for (const block of snapshot.blocks) this.#blocks.set(block.id, blockKey(block));
      for (const line of snapshot.connectors) this.#lines.set(line.id, line.id);
      return;
    }
    if (name !== "board.patch") return;
    const patch = BOARD_PATCH.read(data, "data");
    for (const block of patch.blocks) this.#blocks.set(block.id, blockKey(block));
    for (const id of patch.removed) this.#blocks.delete(id);
    for (const line of patch.connectors) this.#lines.set(line.id, line.id);
    for (const id of patch.disconnected) this.#lines.delete(id);
  }

  /**
   * What this page draws now.
   */
  held(): Held {
    return {
      blocks: [...this.#blocks.values()].toSorted(),
      lines: [...this.#lines.keys()].toSorted(),
    };
  }

  /**
   * Stops asking; the last wait ends when the bridge closes.
   */
  stop(): Promise<void> {
    this.#running = false;
    return this.#loop;
  }
}

/**
 * What the core's own copy holds, as the page is sent it.
 */
async function coreHolds(core: AppCore, board: string): Promise<Held> {
  const snapshot = await core.openBoard(board);
  return {
    blocks: snapshot.blocks.map(blockKey).toSorted(),
    lines: snapshot.connectors.map((line) => line.id).toSorted(),
  };
}

/**
 * What the board actor holds, as an agent's replica of it, a copy the core never touches.
 */
function actorHolds(agent: CollaborationClient, board: string): Held {
  const replica = present(agent.replica(board), "the agent's replica");
  return {
    blocks: [...replica.blocks().values()].map(blockKey).toSorted(),
    lines: [...replica.connectors().keys()].toSorted(),
  };
}

/**
 * How long the copies have to agree after a step: far more than a change takes to reach a page.
 */
const AGREE_LIMIT_MS = 10_000;

/**
 * Whether the board holds a block whose key starts with `start`.
 */
function holds(held: Held, start: string): boolean {
  return held.blocks.some((key) => key.startsWith(start));
}

/**
 * Waits until the board actor holds what `until` looks for and every page and the core hold the
 * same board as it, and answers it. Fails naming what each copy held.
 */
async function agree(
  core: AppCore,
  board: string,
  agent: CollaborationClient,
  pages: readonly MirrorPage[],
  step: string,
  until: (held: Held) => boolean,
): Promise<Held> {
  const end = performance.now() + AGREE_LIMIT_MS;
  let last = "";
  while (performance.now() < end) {
    const truth = actorHolds(agent, board);
    const views = [await coreHolds(core, board), ...pages.map((page) => page.held())];
    last = JSON.stringify({ truth, views });
    const same = views.every((view) => JSON.stringify(view) === JSON.stringify(truth));
    if (until(truth) && same) return truth;
    await new Promise((done) => setTimeout(done, 10));
  }
  assert(false, `${step}: the copies disagree: ${last}`);
}

/**
 * A core composed as the app's, a vault with one board, an agent on it, and `pages` bridges, one
 * for each page; closed after `run`.
 */
async function withBoard(
  pages: number,
  run: (
    core: AppCore,
    board: string,
    bridges: readonly PageBridge[],
    agent: CollaborationClient,
  ) => Promise<void>,
): Promise<void> {
  // A core composed as the app composes it, in a folder of its own.
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-mirror-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  const bridges = Array.from({ length: pages }, () => new PageBridge(core));
  let agent: CollaborationClient | null = null;
  try {
    // A vault with one board, and an agent whose replica is the board actor's own copy.
    await core.createVault("Mirror", join(root, "Documents"));
    const project = Reflect.get(await core.createProject("Tests", null, null), "created");
    assert(typeof project === "string");
    const board = present((await core.createBoard("Plan", project, null)).board, "the board");
    agent = new CollaborationClient(await core.connectAgent(board));
    await agent.hello({ kind: "agent", name: "Probe" });
    await agent.subscribe(board);
    await run(core, board, bridges, agent);
  } finally {
    agent?.close();
    for (const bridge of bridges) bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * A sticky added at `x`.
 */
function sticky(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x, y: 0, w: 200, h: 200, text: id } },
  };
}

/**
 * A pen stroke drawn on empty board at `x`.
 */
function stroke(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: {
      block: {
        id,
        kind: "stroke",
        x,
        y: 600,
        w: 100,
        h: 10,
        text: "",
        points: [0, 5, 0.5, 100, 5, 0.5],
      },
    },
  };
}

/**
 * Runs `commands` as the person, through a page's bridge.
 */
async function runAsPerson(bridge: PageBridge, board: string, ...commands: CommandCall[]) {
  const answer = await ask(bridge, { type: "board.run", board, commands, note: null });
  assertEquals(answer["ok"], true, JSON.stringify(answer));
  return answer;
}

/**
 * Undoes or redoes the person's last change, through a page's bridge.
 */
async function step(bridge: PageBridge, board: string, which: "undo" | "redo") {
  return await ask(bridge, { type: "board.history", board, step: which });
}

/**
 * Tells a bridge whether its page is on screen.
 */
async function shown(bridge: PageBridge, value: boolean): Promise<void> {
  const reply = await bridge.call("app.window.shown", { shown: value });
  assert(reply.ok, "shown is said");
}

/**
 * The start of the parity sequence: two stickies joined by a line, then grouped. Answers once
 * every copy agrees.
 */
async function groupedPair(
  core: AppCore,
  board: string,
  bridge: PageBridge,
  agent: CollaborationClient,
  pages: readonly MirrorPage[],
): Promise<void> {
  await runAsPerson(bridge, board, sticky("s1", 0), sticky("s2", 400));
  await runAsPerson(bridge, board, {
    command: "board.connector.add",
    input: { id: "l1", from: "s1", to: "s2" },
  });
  await agree(
    core,
    board,
    agent,
    pages,
    "two stickies and a line",
    (held) => held.lines.length === 1,
  );
  await runAsPerson(bridge, board, {
    command: "board.block.group",
    input: { blocks: ["s1", "s2"], id: "g1" },
  });
  await agree(core, board, agent, pages, "grouped", (held) => holds(held, "s1 in g1"));
}

Deno.test("page mirror: group, pen stroke, undo: the page holds the core's board after each step", async () => {
  await withBoard(1, async (core, board, [bridge], agent) => {
    const page = new MirrorPage(present(bridge), board);
    await page.open();
    try {
      await groupedPair(core, board, present(bridge), agent, [page]);
      await runAsPerson(present(bridge), board, stroke("p1", 0));
      await agree(core, board, agent, [page], "the stroke", (held) => holds(held, "p1 "));
      // The undo takes back the stroke, its own last change, and nothing else.
      assertEquals((await step(present(bridge), board, "undo"))["ok"], true);
      const undone = await agree(
        core,
        board,
        agent,
        [page],
        "the stroke undone",
        (held) => !holds(held, "p1 "),
      );
      assert(holds(undone, "s1 in g1"), "the group stays");
      assertEquals(undone.lines, ["l1"], "the line stays");
      // Undo again takes back the group, still in step; redo brings it back.
      await step(present(bridge), board, "undo");
      await agree(core, board, agent, [page], "the group undone", (held) => !holds(held, "g1 "));
      await step(present(bridge), board, "redo");
      await agree(
        core,
        board,
        agent,
        [page],
        "the group redone",
        (held) => holds(held, "s1 in g1"),
      );
    } finally {
      await page.stop().catch(() => {});
    }
  });
});

Deno.test("page mirror: two pages on one vault, one hidden, and each holds the core's board", async () => {
  await withBoard(2, async (core, board, [working, watching], agent) => {
    const page = new MirrorPage(present(working), board);
    const watcher = new MirrorPage(present(watching), board);
    await page.open();
    await watcher.open();
    try {
      await groupedPair(core, board, present(working), agent, [page, watcher]);
      // The second page goes to the background; the page in use goes on hearing every change.
      // With one bridge for both, as the development server had, this is where they parted.
      await shown(present(watching), false);
      await runAsPerson(present(working), board, stroke("p1", 0));
      await step(present(working), board, "undo");
      await step(present(working), board, "undo");
      await agree(
        core,
        board,
        agent,
        [page],
        "undone with a page hidden",
        (held) => !holds(held, "g1 ") && !holds(held, "p1 "),
      );
      // Shown again, the hidden page is sent the board afresh and agrees too.
      await shown(present(watching), true);
      await agree(
        core,
        board,
        agent,
        [page, watcher],
        "the hidden page back",
        (held) => !holds(held, "g1 "),
      );
    } finally {
      await page.stop();
      await watcher.stop();
    }
  });
});

Deno.test("page mirror: an undo sent while a drag's run is on its way leaves every copy agreeing", async () => {
  await withBoard(1, async (core, board, [bridge], agent) => {
    const page = new MirrorPage(present(bridge), board);
    await page.open();
    try {
      await groupedPair(core, board, present(bridge), agent, [page]);
      // The drop and the Ctrl+Z leave together, as a press the moment the pointer lets go.
      const drag = ask(present(bridge), {
        type: "board.run",
        board,
        commands: [{ command: "board.block.move", input: { id: "g1", x: 100, y: 100 } }],
        note: null,
      });
      const undo = step(present(bridge), board, "undo");
      const [dragged] = await Promise.all([drag, undo]);
      // Taken first, the drag is done; taken second, the undo has taken the group away and the
      // drag is refused by name. Either way the copies agree below.
      assert(dragged["ok"] === true || dragged["code"] === "missing", JSON.stringify(dragged));
      const held = await agree(core, board, agent, [page], "the drag and the undo", () => true);
      // Whichever the board took first, the undo took back one change of the person's only.
      assert(holds(held, "s1 "), "the stickies stay");
      assertEquals(held.lines, ["l1"]);
    } finally {
      await page.stop();
    }
  });
});

Deno.test("page mirror: an undo while an agent edits takes back only the person's change", async () => {
  await withBoard(1, async (core, board, [bridge], agent) => {
    // The page follows the board, and the person makes the grouped pair and a stroke.
    const page = new MirrorPage(present(bridge), board);
    await page.open();
    try {
      await groupedPair(core, board, present(bridge), agent, [page]);
      await runAsPerson(present(bridge), board, stroke("p1", 0));
      const edits = Promise.all([
        agent.run(board, [sticky("a1", 900)]),
        step(present(bridge), board, "undo"),
        agent.run(board, [sticky("a2", 1_300)]),
      ]);
      await edits;
      const held = await agree(
        core,
        board,
        agent,
        [page],
        "the agent's edits and the undo",
        (now) => holds(now, "a1 ") && holds(now, "a2 ") && !holds(now, "p1 "),
      );
      assert(holds(held, "s1 in g1"), "the person's group is not undone by the agent's edits");
    } finally {
      await page.stop();
    }
  });
});

Deno.test("page mirror: an agent that disconnects holding a lock leaves every copy agreeing", async () => {
  await withBoard(1, async (core, board, [bridge], agent) => {
    const page = new MirrorPage(present(bridge), board);
    await page.open();
    const leaving = new CollaborationClient(await core.connectAgent(board));
    try {
      await groupedPair(core, board, present(bridge), agent, [page]);
      await leaving.hello({ kind: "agent", name: "Leaving" });
      await leaving.subscribe(board);
      assertEquals((await leaving.run(board, [sticky("x1", 2_000)])).type, "done");
      const locked = await leaving.lock(board, ["x1"]);
      assertEquals(locked.type, "done", JSON.stringify(locked));
      leaving.close();
      // Its hold ends as it goes: the person moves its sticky, then undoes the move.
      await runAsPerson(present(bridge), board, {
        command: "board.block.move",
        input: { id: "x1", x: 2_400, y: 0 },
      });
      await agree(
        core,
        board,
        agent,
        [page],
        "the person moves its sticky",
        (held) => holds(held, "x1 in board at 2400,0"),
      );
      await step(present(bridge), board, "undo");
      await agree(
        core,
        board,
        agent,
        [page],
        "after the agent left",
        (held) => holds(held, "x1 in board at 2000,0") && holds(held, "s1 in g1"),
      );
    } finally {
      leaving.close();
      await page.stop();
    }
  });
});

Deno.test("page mirror: a drop that connects blocks brought close undoes in step on every copy", async () => {
  await withBoard(1, async (core, board, [bridge], agent) => {
    const page = new MirrorPage(present(bridge), board);
    await page.open();
    try {
      await groupedPair(core, board, present(bridge), agent, [page]);
      await runAsPerson(present(bridge), board, sticky("s3", 1_200));
      // With "Connect blocks brought close" on, one drop is two changes: the move, then the line
      // the page draws to the block it was dropped beside (#1821).
      await runAsPerson(present(bridge), board, {
        command: "board.block.move",
        input: { id: "s3", x: 700, y: 0 },
      });
      await runAsPerson(present(bridge), board, {
        command: "board.connector.add",
        input: { id: "l2", from: "s2", to: "s3" },
      });
      await agree(
        core,
        board,
        agent,
        [page],
        "dropped and connected",
        (held) => held.lines.length === 2,
      );
      // The first undo takes the line back, the second the move; the group and its line stay.
      await step(present(bridge), board, "undo");
      await agree(
        core,
        board,
        agent,
        [page],
        "the line undone",
        (held) => held.lines.length === 1 && holds(held, "s3 in board at 700,0"),
      );
      await step(present(bridge), board, "undo");
      const back = await agree(
        core,
        board,
        agent,
        [page],
        "the move undone",
        (held) => holds(held, "s3 in board at 1200,0"),
      );
      assert(holds(back, "s1 in g1"));
      assertEquals(back.lines, ["l1"]);
    } finally {
      await page.stop();
    }
  });
});
