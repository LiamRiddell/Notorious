/**
 * How the core leaves a picture whose file the vault doesn't have out of a discard, a restore and
 * an undo of a writer's changes (#4352): a plan with no picture asks the vault nothing, one whose
 * files are all there is planned once, and one that lost a file is planned again without it in the
 * same replay. A vault that can't say refuses the plan and leaves no replay open. The answer names
 * the pictures and says why, and has no such field when none was left out.
 */
import "#every-plugin-model";
import { assertEquals, assertNotStrictEquals, assertRejects } from "@std/assert";
import { present } from "#test-kit";
import { ReplayHost, writeCommitMessage } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import {
  BOARD_AUTHOR_UNDO,
  BOARD_RESTORE,
  ProtocolError,
  THREAD_DISCARDED,
  WorkerChannel,
  type WorkerLike,
} from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { authorUndoView } from "../src/boardAuthorUndo.ts";
import { restoreView } from "../src/boardRestore.ts";
import { picturesLeftOutView } from "../src/picturesLeftOut.ts";
import {
  discardedBoard,
  type PicturesLeftOut,
  ReplayService,
  type ReplayServiceOptions,
} from "../src/replayService.ts";

const BOARD = "01JB8Q00000000000000000BEN";
const VAULT = "01JB8Q0000000000000000VAVT";
const THREAD = "t-agent-1";
const LOST = "01JB8Q00000000000000000AAA.png";
const HELD = "01JB8Q00000000000000000BBB.png";
const AGENT = { kind: "agent" as const, name: "Research" };

/**
 * The history worker on the test's own thread, which knows the picture kind and keeps the type of
 * each message it is sent.
 */
class HistoryHere implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly asked: string[] = [];
  readonly #host = new ReplayHost(
    (reply) => queueMicrotask(() => this.onmessage?.(new MessageEvent("message", { data: reply }))),
    (work) => work(),
  );

  postMessage(message: unknown): void {
    this.asked.push(String(ownField(message, "type")));
    this.#host.receive(message, Number(ownField(message, "id")));
  }

  terminate(): void {}
}

/**
 * A board where the agent removed a sticky and `pictures`.
 */
function history(...pictures: string[]): Uint8Array {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Tent" });
  pictures.forEach((asset, at) => {
    const image = { asset, width: 640, height: 480 };
    board.addBlock({ id: `p${at}`, kind: "image", x: 0, y: 0, w: 320, h: 240, text: "", image });
  });
  board.commit(writeCommitMessage({ kind: "person", name: "Sam" }, null, null, 1));
  for (const id of [...board.blocks().keys()]) board.removeBlock(id);
  board.commit(writeCommitMessage(AGENT, null, THREAD, 2));
  return board.document.exportSnapshot();
}

type Missing = NonNullable<ReplayServiceOptions["missingPictures"]>;

/**
 * Runs `run` with a service whose vault answers `missing`, and the worker that serves it.
 */
async function withService(
  missing: Missing,
  run: (service: ReplayService, worker: HistoryHere) => Promise<void>,
): Promise<void> {
  const worker = new HistoryHere();
  const service = new ReplayService({
    notify: () => {},
    startWorker: () => Promise.resolve(new WorkerChannel(worker)),
    lingerMs: 0,
    missingPictures: missing,
  });
  try {
    await run(service, worker);
  } finally {
    await service.closeAll();
  }
}

/**
 * Each of the three plans of `state`, by the message that asks for it.
 */
function plansOf(service: ReplayService, state: Uint8Array) {
  const read = () => Promise.resolve(state);
  return {
    "replay.discard": () => service.discardPlan(BOARD, VAULT, read, THREAD, null),
    "replay.restore": () => service.restorePlan(BOARD, VAULT, read, { index: 1 }, null),
    "replay.undoAuthor": () => service.undoAuthorPlan(BOARD, VAULT, read, AGENT, 0, null, null),
  };
}

Deno.test("pictures left out: a plan with no picture asks the vault nothing", async () => {
  let asks = 0;
  await withService(() => Promise.resolve([String(++asks)]), async (service, worker) => {
    for (const [message, plan] of Object.entries(plansOf(service, history()))) {
      worker.asked.length = 0;
      const { calls, picturesLeftOut } = await plan();
      assertEquals([calls.length, picturesLeftOut], [1, { count: 0, blocks: [] }], message);
      assertEquals(worker.asked.filter((type) => type === message).length, 1);
    }
  });
  assertEquals(asks, 0);
});

Deno.test("pictures left out: a plan whose files are all there is made once", async () => {
  const asked: unknown[] = [];
  const none: Missing = (vault, pictures) => {
    asked.push([vault, [...pictures]]);
    return Promise.resolve([]);
  };
  await withService(none, async (service, worker) => {
    for (const [message, plan] of Object.entries(plansOf(service, history(LOST, HELD)))) {
      worker.asked.length = 0;
      const { calls, picturesLeftOut } = await plan();
      assertEquals([calls.length, picturesLeftOut.count], [3, 0], message);
      assertEquals(worker.asked.filter((type) => type === message).length, 1);
    }
  });
  assertEquals(asked, Array.from({ length: 3 }, () => [VAULT, [LOST, HELD]]));
});

Deno.test("pictures left out: a plan that lost a file is made again without it, in the same replay", async () => {
  await withService(() => Promise.resolve([LOST]), async (service, worker) => {
    for (const [message, plan] of Object.entries(plansOf(service, history(LOST, HELD)))) {
      worker.asked.length = 0;
      const { calls, kept, picturesLeftOut } = await plan();
      assertEquals([calls.length, kept], [2, 0], message);
      assertEquals(picturesLeftOut, { count: 1, blocks: ["p0"] });
      assertEquals(worker.asked.filter((type) => type === message).length, 2);
      assertEquals(worker.asked.filter((type) => type === "replay.open").length, 1);
    }
  });
});

Deno.test("pictures left out: fault: a vault that can't say refuses the plan and leaves no replay open", async () => {
  // The vault's thread stopping is not the history worker stopping, and keeps its own words.
  const fails: Missing = () =>
    Promise.reject(new ProtocolError("closed", "the vault's thread stopped"));
  await withService(fails, async (service) => {
    for (const plan of Object.values(plansOf(service, history(LOST)))) {
      await assertRejects(plan, ProtocolError, "the vault's thread stopped");
      assertEquals(service.size, 0);
    }
  });
});

/**
 * The three answers for plans that left out `picturesLeftOut`, each read back through its schema.
 */
function answersFor(picturesLeftOut: PicturesLeftOut) {
  const counts = { added: 1, changed: 0, removed: 0 };
  const shared = {
    calls: [],
    afterwards: [],
    kept: 0,
    tagsLeftOut: [],
    layersLeftOut: [],
    reactionsLeftOut: 0,
    picturesLeftOut,
  };
  const discarded = THREAD_DISCARDED.read({
    thread: THREAD,
    boards: [{ ...discardedBoard(BOARD, { ...shared, changes: 1, restored: 1 }), refused: null }],
    restored: 1,
    kept: 0,
  }, "discard");
  // A restore and an undo also say which point of the history they go back to.
  const at = { point: 1, clamped: false, note: "Restored" };
  return [
    present(discarded.boards[0]),
    BOARD_RESTORE.read(
      restoreView(
        BOARD,
        { ...shared, ...at, time: 1, blocks: counts, connectors: counts },
        { restored: true, refused: null },
      ),
      "restore",
    ),
    BOARD_AUTHOR_UNDO.read(
      authorUndoView(
        BOARD,
        AGENT,
        0,
        {
          ...shared,
          ...at,
          span: 1,
          changes: 1,
          blocks: 1,
          connectors: 0,
          restored: 1,
          groups: [],
        },
        { undone: true, refused: null },
      ),
      "undo",
    ),
  ];
}

Deno.test("pictures left out: each answer names them and says why, and has no field when there are none", () => {
  for (const answer of answersFor({ count: 101, blocks: ["p0", "p1"] })) {
    assertEquals(answer.picturesLeftOut, {
      count: 101,
      blocks: ["p0", "p1"],
      reason: "The vault doesn't have the files of these pictures now; once it does, restoring " +
        "the board to a point where it held them brings them back.",
    });
  }
  for (const answer of answersFor({ count: 0, blocks: [] })) {
    assertEquals(Object.hasOwn(answer, "picturesLeftOut"), false);
  }
});

Deno.test("pictures left out: the answer copies the ids it was given", () => {
  const blocks = ["p0"];
  const view = picturesLeftOutView({ count: 1, blocks });
  assertEquals(view.picturesLeftOut?.blocks, blocks);
  assertNotStrictEquals(view.picturesLeftOut?.blocks, blocks);
});
