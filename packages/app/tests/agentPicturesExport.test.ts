/**
 * @module
 * The window's side of the export's new pictures (agentPictures.ts, #1735, ADR-0513): a JPEG, a
 * picture of a width in pixels, the board drawn as SVG, and Cancel, which stops the painting of the
 * request it names. A page that cannot make one refuses it `invalid`; a cancel for a request no
 * longer painting changes nothing.
 */
import { assert, assertEquals } from "@std/assert";
import {
  FALLBACK_THEME,
  type ImageSource,
  type SceneBlock,
  type SvgPicture,
} from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { type ImageAnswer, type ImageRequest, MAX_RENDERED_IMAGE } from "@notorious/protocol";
import { AgentPictures, type PaintAs, type PicturePorts } from "../src/agentPictures.ts";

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
 * Ports over a board holding `n1`, with the new ports given and every answer recorded.
 */
function world(extra: Partial<PicturePorts>) {
  // Ports over a board that holds one note, painting as the page would, recording what it is asked.
  const answers: ImageAnswer[] = [];
  const asked: PaintAs[] = [];
  const ports: PicturePorts = {
    source: (ids) => {
      const source: ImageSource = {
        blocks: ids.filter((id) => id === "n1").map(note),
        paths: [],
        theme: FALLBACK_THEME,
      };
      return source;
    },
    paint: () => Promise.resolve(null),
    answer: (answer) => {
      answers.push(answer);
      return Promise.resolve();
    },
    paintAs: (_source, options) => {
      asked.push(options);
      const area = options.area ?? { x: 0, y: 0, w: 200, h: 160 };
      const scale = options.width === null ? options.scale : options.width / area.w;
      const size = {
        width: Math.round(area.w * scale),
        height: Math.round(area.h * scale),
        scale,
        area,
        scaledDown: false,
      };
      return Promise.resolve({ png: new Blob([new Uint8Array([255, 216, 255])]), size });
    },
    ...extra,
  };
  return { ports, answers, asked };
}

/**
 * A request `id` for `n1` with `fields`.
 */
function request(id: string, fields: Partial<ImageRequest> = {}): ImageRequest {
  return { request: id, board: BOARD, blocks: ["n1"], scale: 2, ...fields };
}

Deno.test("a JPEG, or a picture of a width, is painted through the port that takes the options", async () => {
  const { ports, answers, asked } = world({});
  const area = { x: 10, y: 20, w: 100, h: 50 };
  await new AgentPictures(ports).answer(request("r1", { fileType: "jpg", width: 400, area }));
  assertEquals(asked.length, 1);
  assertEquals(asked[0]?.type, "jpg");
  assertEquals(asked[0]?.width, 400);
  assertEquals(asked[0]?.area, area);
  const [answer] = answers;
  assertEquals(answer?.image?.fileType, "jpg");
  assertEquals([answer?.image?.width, answer?.image?.height, answer?.image?.scale], [400, 200, 4]);
});

Deno.test("a PNG of a scale is still painted as it always was, and says nothing of a file type", async () => {
  let plain = 0;
  const { ports, answers, asked } = world({
    paint: (_source, scale) => {
      plain++;
      const area = { x: 0, y: 0, w: 200, h: 160 };
      const size = { width: 400, height: 320, scale, area, scaledDown: false };
      return Promise.resolve({ png: new Blob([new Uint8Array([137, 80, 78, 71])]), size });
    },
  });
  await new AgentPictures(ports).answer(request("r1"));
  assertEquals([plain, asked.length], [1, 0]);
  assertEquals(answers[0]?.image?.fileType, undefined);
});

Deno.test("a page that cannot paint a JPEG, or draw an SVG, refuses invalid", async () => {
  const { ports, answers } = world({ paintAs: undefined });
  const pictures = new AgentPictures(ports);
  await pictures.answer(request("r1", { fileType: "jpg" }));
  await pictures.answer(request("r2", { width: 100 }));
  await pictures.answer(request("r3", { answer: "svg" }));
  assertEquals(answers.map((answer) => answer.refusal?.code), ["invalid", "invalid", "invalid"]);
});

Deno.test("the board drawn as SVG is answered with its document and size, past 16 MB it is refused too_large", async () => {
  const drawn: SvgPicture = {
    svg: "<svg></svg>",
    width: 252,
    height: 232,
    area: { x: -16, y: -16, w: 252, h: 232 },
  };
  let reply: SvgPicture | "too_large" | null = drawn;
  const { ports, answers } = world({ svg: () => Promise.resolve(reply) });
  const pictures = new AgentPictures(ports);
  await pictures.answer(request("r1", { answer: "svg", area: { x: 0, y: 0, w: 9, h: 9 } }));
  assertEquals(answers[0]?.drawing, { svg: "<svg></svg>", width: 252, height: 232 });
  assertEquals(answers[0]?.image, null);
  reply = "too_large";
  await pictures.answer(request("r2", { answer: "svg" }));
  assertEquals(answers[1]?.refusal?.code, "too_large");
  reply = { ...drawn, svg: "x".repeat(MAX_RENDERED_IMAGE + 1) };
  await pictures.answer(request("r3", { answer: "svg" }));
  assertEquals(answers[2]?.refusal?.code, "too_large");
  reply = null;
  await pictures.answer(request("r4", { answer: "svg" }));
  assertEquals(answers[3]?.refusal?.code, "invalid");
  // Blocks that are not on the board are missing, as for a picture.
  reply = drawn;
  await pictures.answer(request("r5", { answer: "svg", blocks: ["gone"] }));
  assertEquals(answers[4]?.refusal?.code, "missing");
});

Deno.test("cancel: the painting of the request named is aborted, and nothing is answered for the cancel", async () => {
  let signal: AbortSignal | null | undefined;
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { ports, answers } = world({
    paintAs: async (_source, options) => {
      signal = options.signal;
      await held;
      return options.signal?.aborted === true ? null : null;
    },
  });
  const pictures = new AgentPictures(ports);
  const painting = pictures.answer(request("r1", { fileType: "jpg" }));
  await Promise.resolve();
  await pictures.answer(request("c1", { answer: "cancel", cancels: "r1", blocks: [] }));
  assert(signal?.aborted === true, "the painter's signal was aborted");
  release();
  await painting;
  // The core no longer waits for r1, so the answer it gets is ignored; only that one is sent.
  assertEquals(answers.length, 1);
  assertEquals(answers[0]?.request, "r1");
});

Deno.test("hostile: a cancel for a request that is not painting, with no target, or a repeated one, changes nothing", async () => {
  const { ports, answers } = world({});
  const pictures = new AgentPictures(ports);
  await pictures.answer(request("c1", { answer: "cancel", cancels: "nobody", blocks: [] }));
  await pictures.answer(request("c2", { answer: "cancel", blocks: [] }));
  await pictures.answer(request("c3", { answer: "cancel", cancels: "__proto__", blocks: [] }));
  await pictures.answer(request("c3", { answer: "cancel", cancels: "__proto__", blocks: [] }));
  assertEquals(answers, []);
  // The window still paints the next picture.
  await pictures.answer(request("r1", { fileType: "jpg" }));
  assertEquals(answers.length, 1);
});
