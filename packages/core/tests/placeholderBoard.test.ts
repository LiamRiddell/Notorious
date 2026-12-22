/**
 * @module
 * A later version's block reaches the page as the placeholder it draws (#1570): the person's view
 * of a board a later version saved hands the page every block of a kind this build does not know
 * as a plain card marked `foreign`, at its stored place and size and with nothing of its own; a
 * move the person makes comes back in the patch as the same placeholder; a rename is refused by
 * name; and no note's Solve work is asked for it. Kinds named like inherited properties and
 * script-shaped kinds are read the same way.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { laterVersionBoard } from "#later-version-board";
import { Board, CrdtDocument } from "@notorious/model";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import type { NoteWorkedOut } from "@notorious/solve-engine";
import { type BoardEvent, BoardView, type Solve } from "../src/boardView.ts";

const BOARD = "01JB8Q00000000000000000FTR";

/**
 * A Solve pool that records the notes it is asked to work out.
 */
class RecordingSolve implements Solve {
  readonly asked: string[] = [];

  work(note: string): Promise<NoteWorkedOut | null> {
    this.asked.push(note);
    return Promise.resolve({ lines: [] });
  }

  prioritize(): void {}
}

/**
 * The person's view of the later version's board on an in-process server.
 */
async function withLaterBoard(
  run: (view: BoardView, person: CollaborationClient, solve: RecordingSolve) => Promise<void>,
): Promise<void> {
  const server = new CollaborationServer();
  const document = CrdtDocument.create();
  document.import(laterVersionBoard());
  server.openBoard(BOARD, Board.open(document));
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const person = new CollaborationClient(clientEnd);
  await person.hello({ kind: "person", name: "Sam" });
  const replica = await person.subscribe(BOARD);
  const solve = new RecordingSolve();
  const events: BoardEvent[] = [];
  const view = new BoardView(BOARD, person, replica, (event) => events.push(event), solve);
  try {
    await run(view, person, solve);
  } finally {
    view.close();
    server.close();
  }
}

Deno.test("the page is handed each later version's block as a placeholder at its place and size", async () => {
  await withLaterBoard(async (view, _person, solve) => {
    const blocks = (await view.snapshot()).blocks;
    const later = blocks.filter((block) => block.foreign === true);
    assertEquals(later.map((block) => block.id), ["later", "proto", "script"]);
    for (const [index, block] of later.entries()) {
      assertEquals([block.x, block.y, block.w, block.h], [400 + index * 200, 50, 120, 90]);
      assertEquals([block.kind, block.title, block.text], ["note", "", ""]);
    }
    const known = blocks.filter((block) => block.foreign !== true).map((block) => block.id);
    assertEquals(known.sort(), ["f1", "n1"]);
    assertEquals(solve.asked, ["n1"], "only the real note is worked out");
  });
});

Deno.test("a move of a later version's block comes back as the placeholder; a rename is refused", async () => {
  await withLaterBoard(async (view, person) => {
    const moved = await person.run(BOARD, [{
      command: "board.block.move",
      input: { id: "proto", x: 10, y: 20 },
    }]);
    assert(moved.type === "done", moved.type === "refused" ? moved.message : moved.type);
    assert(await view.caughtUp(moved.seq ?? 0));
    const proto = (await view.snapshot()).blocks.find((block) => block.id === "proto");
    assertEquals([proto?.x, proto?.y, proto?.foreign], [10, 20, true]);
    const renamed = await person.run(BOARD, [{
      command: "board.block.rename",
      input: { id: "script", title: "mine" },
    }]);
    assert(renamed.type === "refused");
    assertEquals(renamed.code, "not_allowed");
    assertStringIncludes(renamed.message, "a kind this version of Notorious does not know");
  });
});
