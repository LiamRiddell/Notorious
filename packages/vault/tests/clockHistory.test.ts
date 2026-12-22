/**
 * The clock the changes were stamped by is wrong, or was moved while they were made (#3934): set
 * back an hour or a year, forward a year and then back, two changes in the same millisecond. History
 * is thinned by the board's own change times, so a bad time may cost the fine grain of old history
 * but never a block, an edit or the order the changes were made in.
 */
import { assertEquals } from "@std/assert";
import { Board, CrdtDocument, historySpans } from "@notorious/model";
import { present } from "#test-kit";
import { at, DAY, HOUR, REPLICA_A, START, withVaults } from "./historyKit.ts";
import { createBoard, newId, openBoard, thinHistory } from "../module.ts";

const YEAR = 365 * DAY;

/**
 * A change made at a time, in the order the person made it.
 */
type Edit = readonly [id: string, time: number];

/**
 * A board as the next start reads it: its snapshot, its blocks and how many changes it holds.
 */
interface Reading {
  readonly state: Uint8Array;
  readonly blocks: ReturnType<Board["blocks"]>;
  readonly changes: number;
}

/**
 * Makes the edits one after another, each saved as a chunk of its own, and reads the board again
 * from its files.
 */
async function board(edits: readonly Edit[]): Promise<Reading> {
  const readings: Reading[] = [];
  await withVaults(1, async ([storage]) => {
    const made = await at(START, () => createBoard(present(storage), REPLICA_A));
    for (const [id, time] of edits) {
      await at(time, () => {
        made.board.addBlock({ id, kind: "note", x: 0, y: 0, w: 1, h: 1 });
        made.board.commit(`add ${id}`);
      });
      await made.store.save();
    }
    // The files read again from nothing, as the next start reads them.
    const again = await openBoard(present(storage), made.id, REPLICA_A);
    readings.push({
      state: again.store.document.exportSnapshot(),
      blocks: again.board.blocks(),
      changes: historySpans(again.store.document).order.length,
    });
  });
  return present(readings[0]);
}

const CASES: readonly (readonly [string, readonly Edit[]])[] = [
  ["back an hour", [["a", START + 2 * HOUR], ["b", START + 1 * HOUR], ["c", START + 3 * HOUR]]],
  ["back a year", [["a", START + YEAR], ["b", START], ["c", START + 1 * HOUR]]],
  ["forward a year", [["a", START], ["b", START + YEAR], ["c", START + YEAR + HOUR]]],
  ["forward a year and back", [["a", START + HOUR], ["b", START + YEAR], ["c", START + 2 * HOUR]]],
  ["two changes in the same millisecond", [["a", START + HOUR], ["b", START + HOUR]]],
  ["a daylight saving hour repeated", [
    ["a", START + 2 * HOUR],
    ["b", START + 3 * HOUR],
    ["c", START + 2 * HOUR],
    ["d", START + 3 * HOUR],
  ]],
];

for (const [name, edits] of CASES) {
  Deno.test(`clock history: ${name}, thinning keeps every block and every change`, async () => {
    const before = await board([...edits, ["late", START + YEAR + 60 * DAY]]);
    // The last edit is two months after the rest, so everything before it is past the retention.
    const thinned = present(thinHistory(before.state, 7 * DAY, []));
    const reopened = CrdtDocument.create();
    reopened.import(thinned.state);
    assertEquals(Board.open(reopened).blocks(), before.blocks, "the board is unchanged");
    const kept = historySpans(reopened).order.length;
    const archived = thinned.piece.checkpoints.reduce((sum, hour) => sum + hour.changes.length, 0);
    // Every change is either still one by one or held in an hour's checkpoint.
    assertEquals(kept + archived >= before.changes - 1, true, `${kept} kept, ${archived} archived`);
    const names = thinned.piece.checkpoints.flatMap((hour) =>
      hour.changes.map((change) => change.message)
    );
    for (const [id] of edits) {
      const here = Board.open(reopened).hasBlock(id);
      assertEquals(here || names.includes(`add ${id}`), true, `${id} is neither kept nor archived`);
    }
  });
}

Deno.test("clock history: thinning a board a year ahead and again back in time never changes its blocks", async () => {
  const first = await board([["a", START], ["b", START + HOUR], ["ahead", START + YEAR]]);
  const once = present(thinHistory(first.state, 7 * DAY, []));
  const document = CrdtDocument.create();
  document.import(once.state);
  // The person now sets the clock back and edits: the new change is older than the cut.
  await at(START + 3 * HOUR, () => {
    const edited = Board.open(document);
    edited.addBlock({ id: "after", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    edited.commit("add after");
  });
  const blocks = [...Board.open(document).blocks().keys()].sort();
  assertEquals(blocks, ["a", "after", "ahead", "b"]);
  // Thinned again, the edit that went back in time is not dropped.
  const twice = thinHistory(document.exportSnapshot(), 7 * DAY, []);
  const reopened = CrdtDocument.create();
  reopened.import((twice ?? { state: document.exportSnapshot() }).state);
  assertEquals(Board.open(reopened).hasBlock("after"), true);
});

Deno.test("clock history: new ids made in the same millisecond or after the clock went back never collide", () => {
  const random = (buffer: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(buffer);
  const ids = new Set<string>();
  for (let index = 0; index < 20_000; index++) ids.add(newId(START, random));
  // Back an hour and back a year: still different, and each sorts by its own time.
  for (let index = 0; index < 1_000; index++) ids.add(newId(START - HOUR, random));
  for (let index = 0; index < 1_000; index++) ids.add(newId(START - YEAR, random));
  assertEquals(ids.size, 22_000);
  assertEquals(newId(START - YEAR, random) < newId(START, random), true);
});
