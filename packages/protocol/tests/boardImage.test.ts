/**
 * @module
 * A picture of blocks as it crosses the Core API (#660, ADR-0142): a request names a board, one
 * or more blocks and a whole scale from 1 to 3; an answer carries padded base64 of at most 16 MB
 * with a whole size of 1 to 8,192 pixels each way, or a refusal from a short fixed list. Anything
 * else is refused at the edge.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import {
  IMAGE_ANSWER,
  IMAGE_REFUSALS,
  IMAGE_REQUEST,
  MAX_PICTURE_BLOCKS,
  MAX_RENDERED_IMAGE,
  MAX_RENDERED_SIDE,
  RENDERED_IMAGE,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const BLOCK = "01JB8Q00000000000000000BLK";
const REQUEST = {
  request: "6f1c2a90-1b7e-4c35-9a0f-5d2b8e3c4a11",
  board: BOARD,
  blocks: [BLOCK],
  scale: 2,
};
const PICTURE = { data: "iVBORw0KGgo=", width: 240, height: 120, scale: 2, scaledDown: false };

Deno.test("board image: a request, a picture and a refusal each read", () => {
  assertEquals(check(IMAGE_REQUEST, REQUEST), { ok: true, value: REQUEST });
  const answered = { request: REQUEST.request, image: PICTURE, refusal: null };
  assertEquals(check(IMAGE_ANSWER, answered), { ok: true, value: answered });
  for (const code of IMAGE_REFUSALS) {
    const refusal = { request: "r", image: null, refusal: { code, message: "no" } };
    assertEquals(check(IMAGE_ANSWER, refusal), { ok: true, value: refusal }, code);
  }
  assert(Object.isFrozen(IMAGE_REFUSALS));
});

Deno.test("board image: the size and scale boundaries", () => {
  const edges = [
    { width: 1, height: 1, ok: true },
    { width: MAX_RENDERED_SIDE, height: MAX_RENDERED_SIDE, ok: true },
    { width: 0, height: 1, ok: false },
    { width: MAX_RENDERED_SIDE + 1, height: 1, ok: false },
    { width: 1.5, height: 1, ok: false },
    { width: -1, height: 1, ok: false },
    { width: Number.NaN, height: 1, ok: false },
    { width: Number.POSITIVE_INFINITY, height: 1, ok: false },
  ];
  for (const { width, height, ok } of edges) {
    assertEquals(check(RENDERED_IMAGE, { ...PICTURE, width, height }).ok, ok, `${width}`);
  }
  for (const scale of [1, 2, 3]) assert(check(IMAGE_REQUEST, { ...REQUEST, scale }).ok);
  for (const scale of [0, -0.5, 5, 1.5, Number.NaN, "2", null]) {
    assert(!check(IMAGE_REQUEST, { ...REQUEST, scale }).ok, String(scale));
  }
  assert(check(RENDERED_IMAGE, { ...PICTURE, scale: 0.01, scaledDown: true }).ok);
  // A picture painted at the largest scale a request asks for reads back (#236); one asked for by
  // its width in pixels may be painted at a larger scale, up to the widest picture in one unit.
  assert(check(RENDERED_IMAGE, { ...PICTURE, scale: 4 }).ok);
  assert(check(RENDERED_IMAGE, { ...PICTURE, scale: 4.5 }).ok);
  assert(check(RENDERED_IMAGE, { ...PICTURE, scale: MAX_RENDERED_SIDE }).ok);
  for (const scale of [MAX_RENDERED_SIDE + 1, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert(!check(RENDERED_IMAGE, { ...PICTURE, scale }).ok, String(scale));
  }
});

Deno.test("board image: a width, a file type and a cancel are read, and hostile ones refused (#1735)", () => {
  // The forms a request may take, then each field out of its range.
  for (
    const extra of [{ width: 1 }, { width: MAX_RENDERED_SIDE }, { fileType: "jpg" }, {
      fileType: "png",
    }]
  ) {
    assert(check(IMAGE_REQUEST, { ...REQUEST, ...extra }).ok, JSON.stringify(extra));
  }
  const cancel = { ...REQUEST, blocks: [], answer: "cancel", cancels: "req-1" };
  assert(check(IMAGE_REQUEST, cancel).ok);
  for (
    const extra of [
      { width: 0 },
      { width: MAX_RENDERED_SIDE + 1 },
      { width: 1.5 },
      { width: Number.NaN },
      { width: "100" },
      { fileType: "gif" },
      { fileType: "JPG" },
      { fileType: "svg" },
      { cancels: "../../x" },
      { cancels: "a".repeat(65) },
      { cancels: "" },
      { answer: "everything" },
    ]
  ) {
    assert(!check(IMAGE_REQUEST, { ...REQUEST, ...extra }).ok, JSON.stringify(extra));
  }
  assert(check(RENDERED_IMAGE, { ...PICTURE, fileType: "jpg" }).ok);
  assert(!check(RENDERED_IMAGE, { ...PICTURE, fileType: "gif" }).ok);
});

Deno.test("board image: only padded base64 of at most 16 MB is a picture", () => {
  const good = ["AAAA", "AAA=", "AA==", "iVBORw0KGgo=", "A".repeat(MAX_RENDERED_IMAGE)];
  for (const data of good) {
    assert(check(RENDERED_IMAGE, { ...PICTURE, data }).ok, data.slice(0, 16));
  }
  const bad = [
    "",
    "AAA",
    "A===",
    "AAAAA",
    "AA AA",
    "AA-_",
    "AAAA\n",
    "data:image/png;base64,AAAA",
    "<svg onload=alert(1)>",
    "​AAAA",
    "A".repeat(MAX_RENDERED_IMAGE + 4),
  ];
  for (const data of bad) {
    assert(!check(RENDERED_IMAGE, { ...PICTURE, data }).ok, JSON.stringify(data.slice(0, 32)));
  }
});

Deno.test("hostile: odd requests, blocks, refusals and extra fields are refused", async () => {
  await expectPrototypeUntouched(() => {
    // Requests the core would never send: odd ids, a path, script-shaped blocks, extra fields.
    const requests: unknown[] = [
      { ...REQUEST, request: "" },
      { ...REQUEST, request: "a".repeat(65) },
      { ...REQUEST, request: "../../etc" },
      { ...REQUEST, board: "not a board" },
      { ...REQUEST, blocks: ["<script>"] },
      { ...REQUEST, extra: true },
      ...TEXT_EDGES.map((edge) => ({ ...REQUEST, request: edge })),
      ...PROTOTYPE_WORDS.map((word) => ({ ...REQUEST, [word]: 1 })),
      ...PROTOTYPE_WORDS.map((word) => ({ ...REQUEST, board: word })),
      null,
      [],
      "request",
    ];
    for (const request of requests) {
      assert(!check(IMAGE_REQUEST, request).ok, JSON.stringify(request)?.slice(0, 80));
    }
    // Answers a page must not send: an unknown code, a long reason, extra or missing fields.
    const answers: unknown[] = [
      { request: "r", image: null, refusal: { code: "no_board", message: "x" } },
      { request: "r", image: null, refusal: { code: "constructor", message: "x" } },
      { request: "r", image: null, refusal: { code: "missing", message: "x".repeat(501) } },
      { request: "r", image: { ...PICTURE, extra: 1 }, refusal: null },
      { request: "r", image: PICTURE },
      { request: "r", image: PICTURE, refusal: null, extra: 1 },
    ];
    for (const answer of answers) {
      assert(!check(IMAGE_ANSWER, answer).ok, JSON.stringify(answer).slice(0, 80));
    }
  });
});

Deno.test("board image: a request names a whole board of 10,000 blocks, and no more", () => {
  const named = (count: number) => ({
    ...REQUEST,
    blocks: Array.from({ length: count }, (_, i) => `n${i}`),
  });
  assertEquals(MAX_PICTURE_BLOCKS, 10_000);
  assert(check(IMAGE_REQUEST, named(1_001)).ok);
  assert(check(IMAGE_REQUEST, named(MAX_PICTURE_BLOCKS)).ok);
  assert(!check(IMAGE_REQUEST, named(MAX_PICTURE_BLOCKS + 1)).ok);
  // No block is a source check's shape; the window answers any other request that names none
  // `missing`, as it does a block that is not on the board.
  assert(check(IMAGE_REQUEST, named(0)).ok);
});

Deno.test("board image: a source check names no block, carries its source, and is answered with its problems (#1905)", async () => {
  const asking = { ...REQUEST, blocks: [], answer: "check", source: "flowchart LR\n  a --> b" };
  assert(check(IMAGE_REQUEST, asking).ok);
  const answer = {
    request: "r",
    image: null,
    check: {
      type: "Flowchart",
      problems: [{ message: "Expecting 'NODE'", line: 2, column: null }],
    },
    refusal: null,
  };
  assert(check(IMAGE_ANSWER, answer).ok);
  await expectPrototypeUntouched(() => {
    const refused: unknown[] = [
      // A source past the limit.
      { ...asking, source: "x".repeat(50_001) },
      ...PROTOTYPE_WORDS.map((word) => ({ ...asking, [word]: 1 })),
    ];
    for (const request of refused) {
      assert(!check(IMAGE_REQUEST, request).ok, JSON.stringify(request)?.slice(0, 80));
    }
    const badAnswers: unknown[] = [
      { ...answer, check: { type: "", problems: [] } },
      { ...answer, check: { type: "Flowchart", problems: [{ message: "", line: 1, column: 1 }] } },
      { ...answer, check: { type: "Flowchart", problems: [{ message: "x", line: 0, column: 1 }] } },
      {
        ...answer,
        check: { type: "Flowchart", problems: [{ message: "x", line: 1.5, column: 1 }] },
      },
      {
        ...answer,
        check: {
          type: "Flowchart",
          problems: Array(21).fill({ message: "x", line: 1, column: 1 }),
        },
      },
      { ...answer, check: { type: "Flowchart", problems: [], extra: 1 } },
    ];
    for (const bad of badAnswers) {
      assert(!check(IMAGE_ANSWER, bad).ok, JSON.stringify(bad).slice(0, 80));
    }
  });
});
