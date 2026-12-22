/**
 * @module
 * The window's side of an agent's picture (agentPictures.ts, #660, ADR-0142): the blocks painted
 * at the scale asked and answered as base64 with their size; none of them drawn answers
 * `missing`, a page that cannot paint or a paint that throws answers `invalid`, a PNG past 16 MB
 * answers `too_large`; a request sent again is answered once, and an answer the core cannot take
 * never throws.
 */
import { assert, assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { BridgeError } from "../src/bridge.ts";
import { reported } from "./reportsHeard.ts";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { FALLBACK_THEME, type ImageSource, type SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { type ImageAnswer, type ImageRequest, MAX_RENDERED_IMAGE } from "@notorious/protocol";
import {
  AgentPictures,
  MAX_SHRINKS,
  type PicturePorts,
  REMEMBERED_REQUESTS,
} from "../src/agentPictures.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A note `id` at the origin.
 */
function note(id: string): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 200,
    h: 160,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * A request `id` for `blocks` at `scale`.
 */
function request(id: string, blocks: readonly string[] = ["n1"], scale = 2): ImageRequest {
  return { request: id, board: BOARD, blocks, scale };
}

/**
 * Ports over a board holding `held`, painting with `paint`, recording what is painted and
 * answered.
 */
function ports(held: readonly string[], paint?: PicturePorts["paint"]) {
  const answers: ImageAnswer[] = [];
  const painted: number[] = [];
  const pins: boolean[] = [];
  const picturePorts: PicturePorts = {
    source: (ids, _theme, comments) => {
      pins.push(comments);
      const blocks = ids.filter((id) => held.includes(id)).map(note);
      const source: ImageSource = { blocks, paths: [], theme: FALLBACK_THEME };
      return source;
    },
    paint: paint ?? ((source, scale) => {
      painted.push(scale);
      const png = new Blob([new Uint8Array([137, 80, 78, 71])]);
      const area = { x: 0, y: 0, w: 200, h: 160 };
      const size = { width: 200 * scale, height: 160 * scale, scale, area, scaledDown: false };
      return Promise.resolve(source.blocks.length > 0 ? { png, size } : null);
    }),
    answer: (answer) => {
      answers.push(answer);
      return Promise.resolve();
    },
  };
  return { picturePorts, answers, painted, pins };
}

Deno.test("agent pictures: the blocks are painted at the scale asked and answered", async () => {
  const { picturePorts, answers, painted } = ports(["n1"]);
  await new AgentPictures(picturePorts).answer(request("r1", ["n1", "gone"], 3));
  assertEquals(painted, [3]);
  assertEquals(answers, [{
    request: "r1",
    image: {
      data: "iVBORw==",
      width: 600,
      height: 480,
      scale: 3,
      scaledDown: false,
      area: { x: 0, y: 0, w: 200, h: 160 },
    },
    refusal: null,
  }]);
});

Deno.test("agent pictures: none of the blocks drawn, or no board, answers missing", async () => {
  const { picturePorts, answers, painted } = ports([]);
  await new AgentPictures(picturePorts).answer(request("r1"));
  const noBoard = ports([]);
  await new AgentPictures({ ...noBoard.picturePorts, source: () => null }).answer(request("r2"));
  assertEquals(painted, []);
  assertEquals(answers[0]?.refusal?.code, "missing");
  assertEquals(noBoard.answers[0]?.refusal?.code, "missing");
  assertEquals(answers[0]?.image, null);
});

Deno.test("agent pictures: a page that cannot paint, or a paint that throws, answers invalid", async () => {
  const cannot = ports(["n1"], () => Promise.resolve(null));
  await new AgentPictures(cannot.picturePorts).answer(request("r1"));
  const throws = ports(["n1"], () => Promise.reject(new TypeError("no OffscreenCanvas")));
  const heard = await reported(() => new AgentPictures(throws.picturePorts).answer(request("r2")));
  const refused = ports(["n1"], () => Promise.reject(new DOMException("too big", "EncodingError")));
  const quiet = await reported(() => new AgentPictures(refused.picturePorts).answer(request("r3")));
  for (const answers of [cannot.answers, throws.answers, refused.answers]) {
    assertEquals(answers.length, 1);
    assertEquals(answers[0]?.refusal?.code, "invalid");
    assert(!answers[0]?.refusal?.message.includes("TypeError"), "no raw error reaches the agent");
  }
  // A paint that throws what the platform does not is the page's own failure: the watchdog hears
  // it. The platform's own refusal (a DOMException) is only the refusal.
  assertEquals(heard.length, 1);
  assertInstanceOf(heard[0], TypeError);
  assertEquals(quiet, []);
});

Deno.test("agent pictures: a PNG past 16 MB of base64 answers too_large", async () => {
  // 12 MB of bytes is 16 MB of base64; one more group of three bytes passes it.
  const bytes = new Uint8Array((MAX_RENDERED_IMAGE / 4) * 3 + 3);
  const big = ports(["n1"], () =>
    Promise.resolve({
      png: new Blob([bytes]),
      size: {
        width: 8192,
        height: 8192,
        scale: 1,
        area: { x: 0, y: 0, w: 1, h: 1 },
        scaledDown: true,
      },
    }));
  await new AgentPictures(big.picturePorts).answer(request("r1"));
  assertEquals(big.answers[0]?.refusal?.code, "too_large");
});

/**
 * Ports whose PNG is past 16 MB until the scale falls to `fitsAt`, recording the scales painted.
 */
function heavyUntil(fitsAt: number) {
  const scales: number[] = [];
  const over = new Uint8Array((MAX_RENDERED_IMAGE / 4) * 3 + 3);
  const made = ports(["n1"], (_source, scale) => {
    scales.push(scale);
    return Promise.resolve({
      png: new Blob([scale <= fitsAt ? new Uint8Array([137, 80, 78, 71]) : over]),
      size: { width: 10, height: 10, scale, area: { x: 0, y: 0, w: 1, h: 1 }, scaledDown: false },
    });
  });
  return { ...made, scales };
}

Deno.test("agent pictures: a PNG past 16 MB is painted again smaller and answered, saying so (#564)", async () => {
  const { picturePorts, answers, scales } = heavyUntil(0.8);
  await new AgentPictures(picturePorts).answer(request("r1", ["n1"], 2));
  // 2, then 2 * 0.6 = 1.2, then 1.2 * 0.6 = 0.72 which fits.
  assertEquals(scales.length, 3);
  assertEquals(scales[0], 2);
  assert(Math.abs((scales[1] ?? 0) - 1.2) < 1e-9);
  assertEquals(answers[0]?.refusal, null);
  assertEquals(answers[0]?.image?.scaledDown, true);
  assert(Math.abs((answers[0]?.image?.scale ?? 0) - 0.72) < 1e-9);
});

Deno.test("agent pictures: a PNG that stays past 16 MB is refused after MAX_SHRINKS repaints", async () => {
  const { picturePorts, answers, scales } = heavyUntil(0);
  await new AgentPictures(picturePorts).answer(request("r1"));
  assertEquals(scales.length, MAX_SHRINKS + 1);
  assertEquals(answers[0]?.refusal?.code, "too_large");
});

Deno.test("agent pictures: a tile of a larger page is never repainted smaller", async () => {
  const { picturePorts, answers, scales } = heavyUntil(0);
  await new AgentPictures(picturePorts).answer({
    ...request("r1"),
    area: { x: 0, y: 0, w: 10, h: 10 },
  });
  assertEquals(scales.length, 1);
  assertEquals(answers[0]?.refusal?.code, "too_large");
});

Deno.test("agent pictures: a request sent again after a resume is answered once", async () => {
  const { picturePorts, answers, painted } = ports(["n1"]);
  const pictures = new AgentPictures(picturePorts);
  await pictures.answer(request("r1"));
  await pictures.answer(request("r1"));
  assertEquals(painted.length, 1);
  assertEquals(answers.length, 1);
  // Only the most recent are remembered, so memory stays bounded however many are asked.
  for (let index = 0; index < REMEMBERED_REQUESTS; index += 1) {
    await pictures.answer(request(`fill-${index}`));
  }
  await pictures.answer(request("r1"));
  assertEquals(answers.length, REMEMBERED_REQUESTS + 2);
});

Deno.test("agent pictures: an answer the core refuses never throws", async () => {
  const { picturePorts } = ports(["n1"]);
  const pictures = new AgentPictures({
    ...picturePorts,
    answer: () => Promise.reject(new BridgeError("the core went away")),
  });
  await pictures.answer(request("r1"));
  const throwing = new AgentPictures({
    ...picturePorts,
    source: () => {
      throw new RangeError("hostile");
    },
  });
  // A source that throws is refused as invalid, and the watchdog hears it.
  const heard = await reported(() => throwing.answer(request("r2")));
  assertEquals(heard.length, 1);
  assertInstanceOf(heard[0], RangeError);
});

Deno.test("agent pictures: a failure to send the answer that is not the core's is thrown on", async () => {
  const { picturePorts } = ports(["n1"]);
  const pictures = new AgentPictures({
    ...picturePorts,
    answer: () => Promise.reject(new TypeError("a bug in the page")),
  });
  await assertRejects(() => pictures.answer(request("r1")), TypeError, "a bug in the page");
});

Deno.test("hostile: prototype words as request and block ids are plain text", async () => {
  const { picturePorts, answers } = ports([...PROTOTYPE_WORDS]);
  const pictures = new AgentPictures(picturePorts);
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) await pictures.answer(request(word, [word]));
  });
  assertEquals(answers.map((answer) => answer.request), [...PROTOTYPE_WORDS]);
  assert(answers.every((answer) => answer.image !== null));
});

Deno.test("agent pictures: the comment pins are painted only when the request asks (#208)", async () => {
  const { picturePorts, pins } = ports(["n1"]);
  const pictures = new AgentPictures(picturePorts);
  await pictures.answer(request("r1"));
  await pictures.answer({ ...request("r2"), comments: true });
  await pictures.answer({ ...request("r3"), comments: false });
  assertEquals(pins, [false, true, false]);
});

Deno.test("agent pictures: the theme asked reaches the source, and transparent the painter (#236)", async () => {
  // What each request's source was asked for, and what each painted source carried.
  const themes: unknown[] = [];
  const transparent: unknown[] = [];
  const { picturePorts } = ports(["n1"], (source, scale) => {
    transparent.push(source.transparent);
    const png = new Blob([new Uint8Array([137, 80, 78, 71])]);
    const size = {
      width: 10,
      height: 10,
      scale,
      area: { x: 0, y: 0, w: 5, h: 5 },
      scaledDown: false,
    };
    return Promise.resolve({ png, size });
  });
  const pictures = new AgentPictures({
    ...picturePorts,
    source: (ids, theme, comments, visible) => {
      themes.push(theme);
      return picturePorts.source(ids, theme, comments, visible);
    },
  });
  await pictures.answer({ ...request("t1"), theme: "dark", background: "transparent" });
  await pictures.answer({ ...request("t2"), background: "board" });
  await pictures.answer(request("t3"));
  assertEquals(themes, ["dark", null, null]);
  assertEquals(transparent, [true, undefined, undefined]);
});

Deno.test("agent pictures: a part of the board asked for reaches the painter (#236)", async () => {
  const areas: unknown[] = [];
  const { picturePorts } = ports(["n1"], (source, scale, area) => {
    areas.push(area);
    const png = new Blob([new Uint8Array([137, 80, 78, 71])]);
    const size = {
      width: 10,
      height: 10,
      scale,
      area: area ?? { x: 0, y: 0, w: 5, h: 5 },
      scaledDown: false,
    };
    return Promise.resolve(source.blocks.length > 0 ? { png, size } : null);
  });
  const pictures = new AgentPictures(picturePorts);
  await pictures.answer({ ...request("r1"), area: { x: 10, y: 20, w: 30, h: 40 } });
  await pictures.answer(request("r2"));
  assertEquals(areas, [{ x: 10, y: 20, w: 30, h: 40 }, null]);
});

Deno.test("agent pictures: a preview is painted at the scale that fits its longest side, halved as asked (#160)", async () => {
  // Blocks 600 by 300 with 16 units of room each side: 632 across, so 640 / 632 caps at 1.
  const wide = ports(["n1"]);
  const withBlocks = {
    ...wide.picturePorts,
    source: (): ImageSource => ({
      blocks: [{ ...note("n1"), x: 0, y: 0, w: 6_000, h: 3_000 }],
      paths: [],
      theme: FALLBACK_THEME,
    }),
  };
  await new AgentPictures(withBlocks).answer({ ...request("r1"), preview: 0 });
  await new AgentPictures(withBlocks).answer({ ...request("r2"), preview: 1 });
  assertEquals(wide.painted.length, 2);
  const [full = 0, half = 0] = wide.painted;
  assert(Math.abs(full - 640 / 6_032) < 1e-9, `scale ${full}`);
  assertEquals(half, full / 2);
  // The answer says where the picture sits on the board.
  assertEquals(wide.answers[0]?.image?.area, { x: 0, y: 0, w: 200, h: 160 });
});

Deno.test("agent pictures: a request without preview keeps its scale (#160)", async () => {
  const plain = ports(["n1"]);
  await new AgentPictures(plain.picturePorts).answer(request("r1", ["n1"], 4));
  assertEquals(plain.painted, [4]);
});

Deno.test("agent pictures: the boards the reader may see go to the source, none when the request names none", async () => {
  const seen: (readonly string[] | null)[] = [];
  const held = ports(["n1"]);
  const source = held.picturePorts.source;
  const spying: PicturePorts = {
    ...held.picturePorts,
    source: (ids, theme, comments, visible) => {
      seen.push(visible);
      return source(ids, theme, comments, visible);
    },
  };
  const pictures = new AgentPictures(spying);
  await pictures.answer({ ...request("r1"), visible: [BOARD] });
  await pictures.answer(request("r2"));
  await pictures.answer({ ...request("r3"), visible: [] });
  assertEquals(seen, [[BOARD], null, []]);
  assertEquals(held.answers.every((answer) => answer.image !== null), true);
});
