/**
 * @module
 * Tests for what the everyday run reads and how it compares a restart with what was left
 * (#1379): the app's answers are read through schemas that refuse what the app never answers,
 * an identical restart has no difference, and every way an edit can be lost (a quit in the
 * middle of a save, a block gone or added, a move, a look-alike character, a camera reset) is
 * named.
 */
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { ValidationError } from "@notorious/validation";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  type AppSnapshot,
  type BlockRecord,
  CAMERA_TOLERANCE,
  cameraDifferences,
  compareSnapshots,
  POSITION_TOLERANCE,
  QUOTE_LENGTH,
  quoted,
  sameCamera,
  snapshotOf,
  withCamera,
} from "../../smoke/boardSnapshot.ts";

const BOARD = "01M6DHNRJ0JX7Z8PGY4RGRJNXQ";

const NOTE: BlockRecord = {
  id: "b1",
  kind: "note",
  text: "Milk\nBread",
  x: 120,
  y: 70,
  w: 360,
  h: 210,
};
const STICKY: BlockRecord = {
  id: "b2",
  kind: "sticky",
  text: "Call",
  x: 560,
  y: 60,
  w: 240,
  h: 240,
};

/**
 * A snapshot as the run reads one, with `changes` laid over it.
 */
function snapshot(changes: Partial<AppSnapshot> = {}): AppSnapshot {
  return {
    vault: { id: "01M6DHMMTEZEY3F8RNGVA9ZNEC", name: "Everyday", path: "C:\\run\\Everyday" },
    board: BOARD,
    entries: [
      { kind: "project", name: "Groceries", documentId: null },
      { kind: "board", name: "Weekly plan", documentId: BOARD },
    ],
    blocks: [NOTE, STICKY],
    camera: { x: 434, y: 444, zoom: 1.25 },
    ...changes,
  };
}

/**
 * The app's state as `app.state` answers it, with fields the run does not read.
 */
const STATE = {
  vault: { id: "V", name: "Everyday", path: "C:\\run\\Everyday", board: BOARD, retention: "30d" },
  entries: [{ kind: "board", name: "Weekly plan", documentId: BOARD, id: "7@1", index: 0 }],
  defaultLocation: "C:\\run\\home\\Documents\\Notorious",
  crash: null,
  version: "0.7.1",
};

/**
 * The three answers the app gives, as JSON would carry them, with `blocks` on the board.
 */
function answers(
  blocks: unknown[] = [{ ...NOTE, style: {}, z: "V1" }],
): [unknown, unknown, unknown] {
  return [STATE, { board: BOARD, blocks, seq: 8 }, { camera: { x: 434, y: 444, zoom: 1.25 } }];
}

Deno.test("board snapshot: the app's answers are read into one snapshot", () => {
  const read = snapshotOf(...answers());
  assertEquals(read.vault, { id: "V", name: "Everyday", path: "C:\\run\\Everyday" });
  assertEquals(read.board, BOARD);
  assertEquals(read.blocks, [NOTE], "fields the run does not compare are left out");
  assertEquals(read.camera, { x: 434, y: 444, zoom: 1.25 });
});

Deno.test("board snapshot: answers the app never gives are refused", () => {
  const [state, board] = answers();
  const refused: [unknown, unknown, unknown][] = [
    [{ ...STATE, vault: null }, board, { camera: null }],
    [state, { board: BOARD, blocks: [{ ...NOTE, x: Number.NaN }] }, { camera: null }],
    [state, { board: BOARD, blocks: [{ ...NOTE, w: 0 }] }, { camera: null }],
    [state, { board: BOARD, blocks: [{ ...NOTE, id: "../b1" }] }, { camera: null }],
    [state, { board: BOARD, blocks: [{ ...NOTE, text: "x".repeat(1_000_001) }] }, { camera: null }],
    [state, { board: "not a board", blocks: [] }, { camera: null }],
    [state, board, { camera: { x: 0, y: 0, zoom: Number.POSITIVE_INFINITY } }],
    [state, board, { camera: { x: 0, y: 0 } }],
    [null, board, { camera: null }],
    [state, [], { camera: null }],
  ];
  for (const [index, triple] of refused.entries()) {
    assertThrows(() => snapshotOf(...triple), ValidationError, undefined, `case ${index}`);
  }
});

Deno.test("board snapshot: prototype words as block ids or fields change nothing", () => {
  for (const word of PROTOTYPE_WORDS) {
    const [state, , camera] = answers();
    const block = JSON.parse(
      `{"id":"b1","kind":"note","text":"t","x":0,"y":0,"w":1,"h":1,"${word}":{"polluted":true}}`,
    );
    const read = snapshotOf(state, { board: BOARD, blocks: [block] }, camera);
    assertEquals(Object.keys(read.blocks[0] ?? {}).sort(), [
      "h",
      "id",
      "kind",
      "text",
      "w",
      "x",
      "y",
    ]);
    assertEquals(Reflect.get({}, "polluted"), undefined);
  }
});

Deno.test("board snapshot: a restart that brought everything back has no difference", () => {
  assertEquals(compareSnapshots(snapshot(), snapshot()), []);
  const reordered = snapshot({
    blocks: [STICKY, NOTE],
    entries: [...snapshot().entries].reverse(),
  });
  assertEquals(compareSnapshots(snapshot(), reordered), [], "order is not compared");
});

Deno.test("board snapshot: a quit in the middle of a save that lost the last edit is named", () => {
  const left = snapshot({ blocks: [NOTE, { ...STICKY, text: "Call today" }] });
  const back = snapshot({ blocks: [NOTE, { ...STICKY, text: "Call tod" }] });
  const [difference] = compareSnapshots(left, back);
  assertStringIncludes(
    difference ?? "",
    'sticky b2 text was "Call today" and came back "Call tod"',
  );
  assertEquals(compareSnapshots(left, back).length, 1);
});

Deno.test("board snapshot: a block lost or added is named", () => {
  assertEquals(compareSnapshots(snapshot(), snapshot({ blocks: [NOTE] })), [
    "sticky b2 did not come back",
  ]);
  const extra: BlockRecord = { ...STICKY, id: "b3" };
  assertEquals(compareSnapshots(snapshot(), snapshot({ blocks: [NOTE, STICKY, extra] })), [
    "sticky b3 came back unasked",
  ]);
  assertEquals(compareSnapshots(snapshot(), snapshot({ blocks: [] })).length, 2);
});

Deno.test("board snapshot: a place or a size that moved is named, rounding is not", () => {
  const nudged = { ...NOTE, x: NOTE.x + POSITION_TOLERANCE / 2 };
  assertEquals(compareSnapshots(snapshot(), snapshot({ blocks: [nudged, STICKY] })), []);
  const moved = { ...NOTE, x: NOTE.x + 0.5, h: NOTE.h - 1 };
  assertEquals(compareSnapshots(snapshot(), snapshot({ blocks: [moved, STICKY] })), [
    "note b1 x was 120 and came back 120.5",
    "note b1 h was 210 and came back 209",
  ]);
  for (const edge of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))) {
    const broken = { ...NOTE, y: edge };
    assertEquals(compareSnapshots(snapshot(), snapshot({ blocks: [broken, STICKY] })).length, 1);
  }
});

Deno.test("board snapshot: look-alike, hidden and script-shaped text is compared exactly", () => {
  for (const text of TEXT_EDGES) {
    const left = snapshot({ blocks: [{ ...NOTE, text }] });
    assertEquals(compareSnapshots(left, left), [], "the same text is the same");
  }
  const lookAlike = snapshot({ blocks: [{ ...NOTE, text: "M\u0456lk\nBread" }, STICKY] });
  assertEquals(compareSnapshots(snapshot(), lookAlike).length, 1, "a Cyrillic i is not an i");
  const hidden = snapshot({ blocks: [{ ...NOTE, text: "Milk\u200B\nBread" }, STICKY] });
  assertEquals(compareSnapshots(snapshot(), hidden).length, 1);
  const kind = snapshot({ blocks: [{ ...NOTE, kind: "sticky" }, STICKY] });
  assertEquals(compareSnapshots(snapshot(), kind), ["note b1 came back as a sticky"]);
});

Deno.test("board snapshot: a report quotes text whole up to its limit, and cuts the rest", () => {
  assertEquals(quoted("<script>alert(1)</script>"), '"<script>alert(1)</script>"');
  assertEquals(quoted("a\nb"), '"a\\nb"');
  const long = quoted("x".repeat(100_000));
  assert(long.length <= QUOTE_LENGTH + 3, "the cut text, its quotes and the ellipsis");
  assert(long.endsWith('…"'));
});

Deno.test("board snapshot: the vault, the board on screen and the tree are compared", () => {
  const moved = snapshot({ vault: { ...snapshot().vault, path: "C:\\elsewhere\\Everyday" } });
  assertEquals(compareSnapshots(snapshot(), moved).length, 1);
  const other = snapshot({ board: "01M6DHMTX5CMTH2V1E3371MGD8" });
  assertStringIncludes(compareSnapshots(snapshot(), other)[0] ?? "", "the board on screen");
  const renamed = snapshot({
    entries: [
      { kind: "project", name: "Groceries", documentId: null },
      { kind: "board", name: "Untitled board", documentId: BOARD },
    ],
  });
  assertEquals(compareSnapshots(snapshot(), renamed), [
    `the board "Weekly plan" ${BOARD} did not come back`,
    `the board "Untitled board" ${BOARD} came back unasked`,
  ]);
});

Deno.test("board snapshot: a camera reset, moved or lost is named, a settle is not", () => {
  const camera = { x: 434, y: 444, zoom: 1.25 };
  assertEquals(cameraDifferences(camera, { ...camera, y: 444 + CAMERA_TOLERANCE }), []);
  assertEquals(cameraDifferences(camera, { ...camera, y: 445 }).length, 1);
  assertEquals(cameraDifferences(camera, { ...camera, zoom: 1 }).length, 1, "fitted again");
  assertEquals(cameraDifferences(camera, null).length, 1, "nothing kept");
  assertEquals(cameraDifferences(null, null), []);
  assertEquals(cameraDifferences(null, camera).length, 1);
  assertEquals(cameraDifferences(camera, { ...camera, x: Number.NaN }).length, 1);
});

Deno.test("board snapshot: two cameras are the same view only to the last digit, and none is never the same", () => {
  const camera = { x: 416, y: 466, zoom: 1.25 };
  assert(sameCamera(camera, { ...camera }));
  assert(!sameCamera(camera, { ...camera, y: 456.8 }), "a pan of 9.2 units is a different view");
  assert(!sameCamera(camera, { ...camera, y: 466.0001 }), "even a hair is a different view");
  assert(!sameCamera(camera, { ...camera, zoom: 1.2501 }));
  assert(!sameCamera(camera, null));
  assert(!sameCamera(null, camera));
  assert(!sameCamera(null, null), "no camera yet is not a settled view");
  assert(!sameCamera(camera, { ...camera, x: Number.NaN }), "NaN is never the same");
});

Deno.test("board snapshot: an edit's settled camera is the one expected back, to within the tolerance only", () => {
  const settled = { x: 416, y: 456.8, zoom: 1.25 };
  const expected = withCamera(snapshot(), settled);
  assertEquals(expected.camera, settled);
  assertEquals(expected.blocks, snapshot().blocks, "only the camera is replaced");
  // The restore must match the settled view: a restart that brings back the pre-edit view, or one
  // a unit off, is still a difference.
  assertEquals(cameraDifferences(expected.camera, { ...settled }), []);
  assertEquals(cameraDifferences(expected.camera, { ...settled, y: 466 }).length, 1);
  assertEquals(cameraDifferences(expected.camera, { ...settled, y: settled.y + 1 }).length, 1);
  assertEquals(
    cameraDifferences(expected.camera, { ...settled, y: settled.y + CAMERA_TOLERANCE }),
    [],
  );
});
