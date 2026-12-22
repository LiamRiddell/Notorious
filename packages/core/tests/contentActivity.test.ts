/**
 * An agent's edit to a content document in the activity of every board that shows it (#1677): the
 * derived pointer table is a list of candidates, so a board it names counts only when it is a board
 * of this vault and its own index still points the block at the document. The board the agent named
 * is always told, a forged entry writes nothing on an unrelated board, a vault that is not open or
 * a write with no edit records nothing, and a document shown everywhere costs a bounded look.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { ActivityChange } from "@notorious/protocol";
import {
  type ContentActivityParts,
  type ContentWrite,
  MAX_SHOWING_BOARDS,
  recordContentWrite,
} from "../src/contentActivity.ts";

const ASSET = "01JB8Q00000000000000000DAT";
const NAMED = "01JB8Q00000000000000000BR1";
const SECOND = "01JB8Q00000000000000000BR2";
const THIRD = "01JB8Q00000000000000000BR3";
const FOREIGN = "01JB8Q00000000000000000FOR";

const WRITE: ContentWrite = {
  board: NAMED,
  block: "t1",
  asset: ASSET,
  by: "Research",
  plan: "row.add",
  edits: 3,
};

/**
 * Parts over a vault of `boards`, the derived table naming `places`, and the boards whose own index
 * points at the asset in `pointing` (a "board block" key each).
 */
function fakes(
  places: readonly { board: string; block: string }[],
  pointing: readonly string[],
  boards: readonly string[] = [NAMED, SECOND, THIRD],
) {
  const recorded: { vault: string; changes: readonly ActivityChange[] }[] = [];
  const looked: string[] = [];
  const parts: ContentActivityParts = {
    vaultOf: (board) => boards.includes(board) ? { id: "V1", boards: new Set(boards) } : null,
    places: (_asset, within) => Promise.resolve(places.filter((place) => within.has(place.board))),
    pointsAt: (board, block) => {
      looked.push(`${board} ${block}`);
      return Promise.resolve(pointing.includes(`${board} ${block}`));
    },
    record: (vault, changes) => recorded.push({ vault, changes }),
    now: () => 1_000,
  };
  return { parts, recorded, looked };
}

Deno.test("content activity: every board that shows the document hears of the agent's write, in the agent's name", async () => {
  const { parts, recorded } = fakes(
    [{ board: NAMED, block: "t1" }, { board: SECOND, block: "t7" }, { board: SECOND, block: "t8" }],
    [`${SECOND} t7`, `${SECOND} t8`],
  );
  assertEquals(await recordContentWrite(parts, WRITE), 2);
  assertEquals(recorded.length, 1);
  const [first, second] = recorded[0]?.changes ?? [];
  assertEquals(first?.board, NAMED);
  assertEquals(first?.blocks, ["t1"]);
  assertEquals(second?.board, SECOND);
  assertEquals(second?.blocks, ["t7", "t8"]);
  assertEquals(second?.blockCount, 2);
  assertEquals(first?.author, { kind: "agent", name: "Research" });
  assertEquals([first?.thread, first?.at], [null, 1_000]);
  assert(first?.note?.includes("row.add") && first.note.includes("3 edits"), first?.note ?? "");
});

Deno.test("content activity: a forged entry of the table, a board of another vault and a block that no longer points write nothing", async () => {
  const { parts, recorded, looked } = fakes(
    [
      { board: SECOND, block: "t7" },
      { board: THIRD, block: "forged" },
      { board: FOREIGN, block: "t1" },
      { board: NAMED, block: "gone" },
    ],
    [`${SECOND} t7`],
  );
  assertEquals(await recordContentWrite(parts, WRITE), 2);
  const boards = recorded[0]?.changes.map((change) => change.board);
  assertEquals(boards, [NAMED, SECOND]);
  // The named block is the gateway's own read and is never doubted; the others were checked, the
  // other vault's board never looked at, and a block that no longer points is not named.
  assertEquals(recorded[0]?.changes[0]?.blocks, ["t1"]);
  assert(looked.includes(`${THIRD} forged`) && !looked.some((each) => each.startsWith(FOREIGN)));
});

Deno.test("content activity: a vault that is not open, a write with no edit and a board the table never names record only what is true", async () => {
  const closed = fakes([], [], []);
  assertEquals(await recordContentWrite(closed.parts, WRITE), 0);
  assertEquals(closed.recorded, []);
  const nothing = fakes([{ board: SECOND, block: "t7" }], [`${SECOND} t7`]);
  assertEquals(await recordContentWrite(nothing.parts, { ...WRITE, edits: 0 }), 0);
  assertEquals(nothing.recorded, []);
  // The table naming no one else leaves the named board alone to hear it.
  const alone = fakes([], []);
  assertEquals(await recordContentWrite(alone.parts, WRITE), 1);
});

Deno.test("content activity: a document shown on many boards is recorded on a bounded number, and hostile names are plain text", async () => {
  const many = Array.from(
    { length: 60 },
    (_, at) => `01JB8Q00000000000000000B${String(at).padStart(2, "0")}`,
  );
  const places = many.map((board) => ({ board, block: "t1" }));
  const pointing = many.map((board) => `${board} t1`);
  const { parts, recorded } = fakes(places, pointing, [NAMED, ...many]);
  assertEquals(await recordContentWrite(parts, WRITE), MAX_SHOWING_BOARDS);
  assertEquals(recorded[0]?.changes.length, MAX_SHOWING_BOARDS);
  // A name or a note of any text is data: the entry holds it as it came.
  for (const word of PROTOTYPE_WORDS) {
    const named = fakes([], []);
    await recordContentWrite(named.parts, { ...WRITE, by: word, plan: "row.add" });
    assertEquals(named.recorded[0]?.changes[0]?.author?.name, word);
  }
  assertEquals(Reflect.get({}, "polluted"), undefined);
});
