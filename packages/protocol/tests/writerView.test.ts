/**
 * @module
 * A writer's view in presence (#152, ADR-0150): the part of the board on its screen, carried on
 * the `presence` a writer sends, on each presence entry the server sends back, and on the page's
 * `board.presence` call and the core's presence view. Ordinary: a view reads back as itself, and
 * a presence without one still reads. Boundary: the smallest and largest sides, the coordinate
 * limits. Hostile: numbers that are not finite, sides of no size or below, extra fields,
 * prototype names as fields, a view that is no object, and a message of a megabyte.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  COLLABORATION_PROTOCOL_VERSION,
  CORE_METHOD_TABLE,
  MAX_COORDINATE,
  MAX_VIEW_SIZE,
  MIN_VIEW_SIZE,
  parseClientMessage,
  PRESENCE_VIEW,
  readServerMessage,
  WRITER_VIEW,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const VIEW = { x: -120.5, y: 40, w: 1_280, h: 800 };
const PEER = { kind: "person", name: "Ayo", session: "s3" };

/**
 * A writer's presence message carrying `view`, or none when it is undefined.
 */
function presence(view?: unknown): Record<string, unknown> {
  return {
    type: "presence",
    board: BOARD,
    cursor: { x: 1, y: 2 },
    selection: ["a"],
    ...(view === undefined ? {} : { view }),
  };
}

/**
 * Whether each reader takes `view`: the writer's message, the server's entry, the page's call
 * and the core's view.
 */
function readers(view: unknown): boolean[] {
  const entry = { ...PEER, cursor: null, selection: [], view };
  const call = { board: BOARD, cursor: null, selection: [], view };
  return [
    parseClientMessage(presence(view)).ok,
    readServerMessage({ type: "presence", board: BOARD, presence: [entry] }).ok,
    check(CORE_METHOD_TABLE["board.presence"].params, call).ok,
    check(PRESENCE_VIEW, entry).ok,
  ];
}

Deno.test("writer view: the protocol is at least version 23, which brought it", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 23);
});

Deno.test("writer view: a view reads back as itself everywhere presence goes", () => {
  const parsed = parseClientMessage(presence(VIEW));
  assert(parsed.ok);
  assertEquals<unknown>(parsed.value, presence(VIEW));
  const entry = { ...PEER, cursor: { x: 1, y: 1 }, selection: ["a"], view: VIEW };
  const read = readServerMessage({ type: "presence", board: BOARD, presence: [entry] });
  assert(read.ok);
  assertEquals<unknown>(read.value, { type: "presence", board: BOARD, presence: [entry] });
  assertEquals(readers(VIEW), [true, true, true, true]);
});

Deno.test("writer view: a presence without a view still reads, as a writer with no screen sends", () => {
  const parsed = parseClientMessage(presence());
  assert(parsed.ok);
  assertEquals("view" in parsed.value, false);
  const entry = { ...PEER, cursor: null, selection: [] };
  assert(readServerMessage({ type: "presence", board: BOARD, presence: [entry] }).ok);
  assert(
    check(CORE_METHOD_TABLE["board.presence"].params, { board: BOARD, cursor: null, selection: [] })
      .ok,
  );
  assert(check(PRESENCE_VIEW, entry).ok);
});

Deno.test("writer view: boundary: the smallest and largest sides and the coordinate limits", () => {
  const edges = [
    { x: 0, y: 0, w: MIN_VIEW_SIZE, h: MIN_VIEW_SIZE },
    { x: MAX_COORDINATE, y: -MAX_COORDINATE, w: MAX_VIEW_SIZE, h: MAX_VIEW_SIZE },
    { x: -0, y: 0, w: 1, h: 1 },
  ];
  for (const view of edges) {
    assertEquals(readers(view), [true, true, true, true], JSON.stringify(view));
  }
  const negativeZero = check(WRITER_VIEW, { x: -0, y: 0, w: 1, h: 1 });
  assert(negativeZero.ok && Object.is(negativeZero.value.x, 0), "minus zero reads as zero");
  const past = [
    { ...VIEW, w: MAX_VIEW_SIZE * 1.0001 },
    { ...VIEW, h: MIN_VIEW_SIZE / 2 },
    { ...VIEW, x: MAX_COORDINATE * 2 },
  ];
  for (const view of past) {
    assertEquals(readers(view), [false, false, false, false], JSON.stringify(view));
  }
});

Deno.test("writer view: hostile: numbers that are not finite and sides of no size are refused", () => {
  for (const value of [...NUMERIC_EDGES, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const sides = { ...VIEW, w: value };
    const finitePlace = { ...VIEW, x: value };
    const widthReads = Number.isFinite(value) && value >= MIN_VIEW_SIZE && value <= MAX_VIEW_SIZE;
    const placeReads = Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;
    assertEquals(check(WRITER_VIEW, sides).ok, widthReads, `w ${value}`);
    assertEquals(check(WRITER_VIEW, finitePlace).ok, placeReads, `x ${value}`);
  }
  for (const odd of [null, "1,2,3,4", [0, 0, 1, 1], { x: 0, y: 0, w: 1 }, { ...VIEW, w: "1" }]) {
    assertEquals(readers(odd), [false, false, false, false], JSON.stringify(odd));
  }
});

Deno.test("writer view: hostile: extra fields and prototype names as fields are refused", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(readers({ ...VIEW, zoom: 2 }), [false, false, false, false]);
    for (const word of PROTOTYPE_WORDS) {
      const view = JSON.parse(
        `{"x":0,"y":0,"w":1,"h":1,${JSON.stringify(word)}:{"polluted":true}}`,
      );
      assertEquals(readers(view), [false, false, false, false], word);
    }
  });
});

Deno.test("writer view: hostile: a presence of a megabyte is refused, not read", () => {
  const huge = presence({ ...VIEW, note: "x".repeat(1_000_000) });
  assert(!parseClientMessage(huge).ok);
  const longSelection = { ...presence(VIEW), selection: Array.from({ length: 50_000 }, () => "a") };
  assert(!parseClientMessage(longSelection).ok);
});
