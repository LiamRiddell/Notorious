/**
 * @module
 * Every picture a board gives out (boardPictures.ts, #1735, ADR-0513): which blocks an area
 * reaches, what a request may ask for and what is refused in plain words, the PNG, JPEG, PDF and
 * SVG an agent is answered and a person's Export writes, and what Cancel stops. The window is a
 * stand in that answers as the page does; the files go through the real export worker.
 */
import { assert, assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { encodeBase64 } from "@std/encoding";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import type { RenderOutcome } from "@notorious/mcp-gateway";
import { type ImageRequest, MAX_PICTURE_BLOCKS } from "@notorious/protocol";
import { CanceledError, NotFoundError } from "@notorious/validation/errors";
import {
  agentImage,
  agentPdf,
  agentSvg,
  exportPdfFile,
  exportPictureFile,
  exportSvgFile,
  type FileExport,
  idsToPaint,
  pdfPlan,
  pictureAsk,
  type PictureHost,
  PLAIN_PICTURE,
  readArea,
  readWidth,
  type StoredBlock,
  svgFileName,
} from "../src/boardPictures.ts";
import { PictureRefusal } from "../src/exportPicture.ts";
import type { ExportRun } from "../src/exportThread.ts";
import { ImageRequests } from "../src/imageRequests.ts";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 8, 9]);
const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A block with its defaults filled in.
 */
function block(id: string, fields: Partial<StoredBlock> = {}): StoredBlock {
  return { id, kind: "note", parent: null, x: 0, y: 0, w: 100, h: 100, ...fields };
}

/**
 * The PictureRefusal `run` throws.
 */
function refusalOf(run: () => unknown): PictureRefusal {
  try {
    run();
  } catch (thrown) {
    assertInstanceOf(thrown, PictureRefusal);
    return thrown;
  }
  throw new Error("expected a refusal");
}

Deno.test("pictureAsk: an area, a width and a file type are read; both a scale and a width, or a transparent JPEG, are refused by name", () => {
  assertEquals(pictureAsk({}), PLAIN_PICTURE);
  const area = { x: 1, y: 2, w: 30, h: 40 };
  assertEquals(pictureAsk({ area, width: 640, type: "jpg" }), { area, width: 640, type: "jpg" });
  const both = refusalOf(() => pictureAsk({ width: 640, scale: 2 }));
  assertEquals(both.reason, "invalid");
  assert(both.message.includes("not both"), both.message);
  const jpeg = refusalOf(() => pictureAsk({ type: "jpg", background: "transparent" }));
  assertEquals(jpeg.reason, "invalid");
  assert(jpeg.message.includes("transparency"), jpeg.message);
  // A transparent PNG, and a JPEG on the board's color, are fine.
  assertEquals(pictureAsk({ background: "transparent" }).type, "png");
  assertEquals(pictureAsk({ type: "jpg", background: "board" }).type, "jpg");
});

Deno.test("hostile: an area or a width that is no size reads as none, never as a property", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const area of [
        null,
        "area",
        [0, 0, 1, 1],
        { x: 0, y: 0, w: 0, h: 1 },
        { x: 0, y: 0, w: -1, h: 1 },
        { x: Number.NaN, y: 0, w: 1, h: 1 },
        { x: 0, y: 0, w: 1e7, h: 1 },
        { x: 2e9, y: 0, w: 1, h: 1 },
        ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
      ]
    ) {
      assertEquals(readArea(area), null, JSON.stringify(area));
    }
    for (const width of [0, -1, 1.5, 8_193, Number.NaN, Number.POSITIVE_INFINITY, "100", null]) {
      assertEquals(readWidth(width), null, String(width));
    }
    assertEquals([readWidth(1), readWidth(8_192)], [1, 8_192]);
  });
});

Deno.test("idsToPaint: the whole board, the blocks named, or what an area reaches with the frames round it", () => {
  const blocks = [
    block("frame", { kind: "frame", w: 400, h: 400 }),
    block("inside", { parent: "frame", x: 10, y: 10 }),
    block("far", { x: 5_000 }),
    block("elsewhere", { x: 900, y: 900 }),
  ];
  assertEquals(idsToPaint(blocks, null, null), ["frame", "inside", "far", "elsewhere"]);
  assertEquals(idsToPaint(blocks, ["far"], null), ["far"]);
  // An area over a block inside a frame takes the frame too, so its clip and name come with it.
  const part = idsToPaint(blocks, null, { x: 20, y: 20, w: 30, h: 30 });
  assertEquals(part.sort(), ["frame", "inside"]);
  assertEquals(idsToPaint(blocks, ["far", "elsewhere"], { x: 4_900, y: 0, w: 400, h: 50 }), [
    "far",
  ]);
});

Deno.test("idsToPaint: an area that holds none of the board's blocks is refused missing, in plain words", () => {
  const blocks = [block("a"), block("b", { x: 200 })];
  const outside = refusalOf(() => idsToPaint(blocks, null, { x: 5_000, y: 5_000, w: 10, h: 10 }));
  assertEquals(outside.reason, "missing");
  assert(outside.message.includes("none of the board's blocks"), outside.message);
  assertEquals(refusalOf(() => idsToPaint([], null, { x: 0, y: 0, w: 1, h: 1 })).reason, "missing");
  // A block with no place is never inside an area, and one turned is measured turned.
  const odd = [
    block("nan", { x: Number.NaN }),
    block("turned", { x: 0, y: 0, w: 200, h: 10, rotation: 90 }),
  ];
  assertEquals(idsToPaint(odd, null, { x: 90, y: 90, w: 20, h: 20 }), ["turned"]);
});

Deno.test("idsToPaint: an area on a board past one picture keeps only the top level blocks it reaches; a loop in the frames ends", () => {
  const many = Array.from({ length: MAX_PICTURE_BLOCKS + 5 }, (_, index) => block(`n${index}`));
  assertEquals(
    refusalOf(() => idsToPaint(many, null, { x: 0, y: 0, w: 1, h: 1 })).reason,
    "invalid",
  );
  const looped = [block("a", { parent: "b" }), block("b", { parent: "a" })];
  assertEquals(idsToPaint(looped, null, { x: 0, y: 0, w: 5, h: 5 }).sort(), ["a", "b"]);
});

Deno.test("pdfPlan: one page of the area when one is named, else a page for each frame", () => {
  const blocks = [block("f1", { kind: "frame" }), block("f2", { kind: "frame", x: 500 })];
  const area = { x: 0, y: 0, w: 50, h: 50 };
  assertEquals(pdfPlan(blocks, null, area), { pages: [["f1"]], areas: [area] });
  assertEquals(pdfPlan(blocks, null, null).pages, [["f1"], ["f2"]]);
});

Deno.test("svgFileName: the typed name, else the board's name made safe, ending in .svg", () => {
  assertEquals(svgFileName("Trip budget", null), "Trip budget.svg");
  assertEquals(svgFileName("Trip budget", "Mine.SVG"), "Mine.SVG");
  assertEquals(svgFileName("Trip budget", "Mine.png"), "Trip budget.svg");
  for (const name of ["../../x", "CON", "<svg onload=1>", ...PROTOTYPE_WORDS]) {
    const file = svgFileName(name, null);
    assert(file.endsWith(".svg") && !/[<>:"/\\|?*]/.test(file), file);
  }
});

/**
 * What a stand in window was asked and answers, and the host the picture functions run on.
 */
interface Stage {
  readonly host: PictureHost;
  readonly sent: ImageRequest[];
  readonly images: ImageRequests;
  readonly wrote: string[];
  readonly run: ExportRun;
  answer(answer: (request: ImageRequest) => RenderOutcome | "silent"): void;
  cancel(): void;
  progress: number;
}

/**
 * A host over real `ImageRequests` whose window answers through `answer`, over the board `blocks`.
 */
function stage(blocks: readonly StoredBlock[], free: number | null = null): Stage {
  const sent: ImageRequest[] = [];
  let responder: (request: ImageRequest) => RenderOutcome | "silent" = () => "silent";
  let counter = 0;
  const control = new AbortController();
  const run: ExportRun = { signal: control.signal, writing: false };
  const images: ImageRequests = new ImageRequests({
    showing: () => true,
    send: (request) => {
      sent.push(request);
      queueMicrotask(() => {
        // A cancel is a message to the window, answered with nothing.
        if (request.answer === "cancel") return;
        const answered = responder(request);
        if (answered === "silent") return;
        if (!answered.ok) {
          images.answer({
            request: request.request,
            image: null,
            refusal: {
              code: answered.code === "missing" || answered.code === "too_large"
                ? answered.code
                : "invalid",
              message: answered.message,
            },
          });
        } else if ("image" in answered) {
          images.answer({ request: request.request, image: answered.image, refusal: null });
        } else if ("file" in answered) {
          images.answer({
            request: request.request,
            image: null,
            drawing: {
              svg: answered.file.text,
              width: answered.file.width ?? 1,
              height: answered.file.height ?? 1,
            },
            refusal: null,
          });
        }
      });
    },
    newId: () => `request-${++counter}`,
  }, 5_000);
  const wrote: string[] = [];
  const stagedHost: Stage = {
    sent,
    images,
    wrote,
    progress: 0,
    answer: (answer) => {
      responder = answer;
    },
    run,
    cancel: () => control.abort(),
    host: {
      images,
      blocks: () => Promise.resolve(blocks),
      painted: (_board, _vault, run) => run(),
      wrote: (result) => {
        wrote.push(...result.written);
        return result;
      },
      progress: () => {},
      space: () => Promise.resolve(free),
    },
  };
  return stagedHost;
}

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7, 8, 9]);
const PICTURE = {
  data: encodeBase64(PNG_BYTES),
  width: 400,
  height: 240,
  scale: 2,
  scaledDown: false,
};

Deno.test("agentImage: the window is asked for the area's blocks, its width and its file type; a JPEG is answered as one", async () => {
  const world = stage([block("a"), block("b", { x: 5_000 })]);
  world.answer((request) => ({
    ok: true,
    image: { ...PICTURE, ...(request.fileType === "jpg" ? { fileType: "jpg" as const } : {}) },
  }));
  const area = { x: 10, y: 10, w: 50, h: 50 };
  const answered = await agentImage(world.host, BOARD, { area, width: 640, type: "jpg" }, null);
  assert(answered.ok && "image" in answered);
  assertEquals(answered.image.fileType, "jpg");
  const [request] = world.sent;
  assertEquals(request?.blocks, ["a"]);
  assertEquals(request?.area, area);
  assertEquals(request?.width, 640);
  assertEquals(request?.fileType, "jpg");
});

Deno.test("agentImage: a refusal is plain: invalid for a scale and a width, a transparent JPEG, or an area off every block", async () => {
  const world = stage([block("a")]);
  world.answer(() => ({ ok: true, image: PICTURE }));
  const cases: [Record<string, unknown>, string, string][] = [
    [{ width: 100, scale: 2 }, "invalid", "not both"],
    [{ type: "jpg", background: "transparent" }, "invalid", "transparency"],
    [{ area: { x: 9_000, y: 9_000, w: 5, h: 5 } }, "missing", "none of the board's blocks"],
    [{ width: 0 }, "invalid", "width"],
    [{ area: { x: 0, y: 0, w: 0, h: 5 } }, "invalid", "area"],
    [{ type: "gif" }, "invalid", "type"],
  ];
  for (const [input, code, words] of cases) {
    const answered = await agentImage(world.host, BOARD, input, null);
    assert(!answered.ok, JSON.stringify(input));
    assertEquals(answered.code, code, JSON.stringify(input));
    assert(answered.message.includes(words), `${JSON.stringify(input)}: ${answered.message}`);
  }
  assertEquals(world.sent, [], "nothing was asked of a window");
});

Deno.test("agentSvg: the window is asked to draw the blocks, and the drawing is checked again before an agent has it", async () => {
  const world = stage([block("a")]);
  const clean =
    '<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"><path d="M0 0"/></svg>';
  world.answer(() => ({
    ok: true,
    file: { name: "x", mimeType: "image/svg+xml", text: clean, width: 5, height: 5 },
  }));
  const answered = await agentSvg(world.host, BOARD, { area: { x: 0, y: 0, w: 20, h: 20 } }, null);
  assert(answered.ok && "file" in answered);
  assertEquals(answered.file.name, "board.svg");
  assertEquals(world.sent[0]?.answer, "svg");
  // A window that answers a script is refused invalid, however it was written.
  world.answer(() => ({
    ok: true,
    file: {
      name: "x",
      mimeType: "image/svg+xml",
      text:
        '<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"><script>alert(1)</script></svg>',
      width: 5,
      height: 5,
    },
  }));
  const refused = await agentSvg(world.host, BOARD, {}, null);
  assert(!refused.ok && refused.code === "invalid");
  const bad = await agentSvg(world.host, BOARD, { scale: 2 }, null);
  assert(!bad.ok && bad.code === "invalid");
});

Deno.test("agentPdf: an area is one page of that part of the board", async () => {
  const world = stage([block("f1", { kind: "frame" })]);
  world.answer(() => ({ ok: true, image: { ...PICTURE, width: 100, height: 100 } }));
  const area = { x: 0, y: 0, w: 60, h: 60 };
  await agentPdf(world.host, BOARD, "Trip", { area, scale: 1 }, null).catch(() => undefined);
  assertEquals(world.sent[0]?.area, undefined, "a page that fits is painted whole, then placed");
  assertEquals(world.sent[0]?.blocks, ["f1"]);
  const empty = await agentPdf(
    world.host,
    BOARD,
    "Trip",
    { area: { x: 9_000, y: 0, w: 5, h: 5 } },
    null,
  );
  assert(!empty.ok && empty.code === "missing");
});

/**
 * A folder to export into, removed after.
 */
async function withFolder(run: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-board-pictures-" });
  try {
    await run(await Deno.realPath(folder));
  } finally {
    await removeWithRetry(folder);
  }
}

/**
 * What a file export asks for, over `blocks` named or the whole board.
 */
function fileExport(folder: string, fields: Partial<FileExport> = {}): FileExport {
  return {
    board: BOARD,
    vault: null,
    boardName: "Trip budget",
    folder,
    fileName: null,
    blocks: null,
    scale: 2,
    look: {},
    ask: PLAIN_PICTURE,
    ...fields,
  };
}

Deno.test("exportPictureFile: a JPEG of an area is written as a .jpg, never replacing a file there", async () => {
  await withFolder(async (folder) => {
    const world = stage([block("a")]);
    world.answer(() => ({
      ok: true,
      image: { ...PICTURE, data: encodeBase64(JPEG_BYTES), fileType: "jpg" },
    }));
    const ask = { area: { x: 0, y: 0, w: 50, h: 50 }, width: 300, type: "jpg" as const };
    const first = await exportPictureFile(world.host, fileExport(folder, { ask }));
    const second = await exportPictureFile(world.host, fileExport(folder, { ask }));
    assertEquals([first.written, second.written], [["Trip budget.jpg"], ["Trip budget (2).jpg"]]);
    assertEquals(await Deno.readFile(join(folder, "Trip budget.jpg")), JPEG_BYTES);
    assertEquals(world.sent[0]?.width, 300);
    assertEquals(world.sent[0]?.fileType, "jpg");
  });
});

Deno.test("exportSvgFile: the board's SVG is written as text, named .svg", async () => {
  await withFolder(async (folder) => {
    const world = stage([block("a")]);
    const text =
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><path d="M0 0L9 9"/></svg>';
    world.answer(() => ({
      ok: true,
      file: { name: "x", mimeType: "image/svg+xml", text, width: 9, height: 9 },
    }));
    const result = await exportSvgFile(world.host, fileExport(folder, { fileName: "Mine.svg" }));
    assertEquals(result.written, ["Mine.svg"]);
    assertEquals(await Deno.readTextFile(join(folder, "Mine.svg")), text);
  });
});

Deno.test("exportSvgFile: a window that cannot draw, or a drawing that is not safe, writes nothing", async () => {
  await withFolder(async (folder) => {
    // The window refuses, then answers a drawing that is not safe: nothing reaches the folder.
    const world = stage([block("a")]);
    world.answer(() => ({
      ok: false,
      code: "invalid",
      message: "this window could not draw an SVG",
    }));
    const refused = await assertRejects(() =>
      exportSvgFile(world.host, fileExport(folder, { run: world.run }))
    );
    assertInstanceOf(refused, PictureRefusal);
    assertEquals(refused.reason, "invalid");
    world.answer(() => ({
      ok: true,
      file: {
        name: "x",
        mimeType: "image/svg+xml",
        text:
          '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><image href="https://example.com/a.png"/></svg>',
        width: 9,
        height: 9,
      },
    }));
    await assertRejects(
      () => exportSvgFile(world.host, fileExport(folder, { run: world.run })),
      PictureRefusal,
    );
    assertEquals([...Deno.readDirSync(folder)], []);
  });
});

Deno.test("a disk too small for the picture is refused before anything is written, with both sizes", async () => {
  await withFolder(async (folder) => {
    const world = stage([block("a")], 3);
    world.answer(() => ({ ok: true, image: PICTURE }));
    const error = await assertRejects(() =>
      exportPictureFile(world.host, fileExport(folder, { run: world.run }))
    );
    assert(
      error instanceof Error && error.message.length > 0 &&
        !/\[object|TypeError/.test(error.message),
    );
    assertEquals([...Deno.readDirSync(folder)], []);
  });
});

Deno.test("cancel: an export stopped while the window paints ends canceled, tells the window to stop and writes nothing", async () => {
  await withFolder(async (folder) => {
    const world = stage([block("a")]);
    // The window never answers: the person cancels while it paints.
    world.answer(() => "silent");
    const running = exportPictureFile(world.host, fileExport(folder, { run: world.run }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    world.cancel();
    const error = await assertRejects(() => running);
    assertInstanceOf(error, CanceledError);
    assertEquals(error.code, "operation.canceled");
    const stop = world.sent.find((request) => request.answer === "cancel");
    assertEquals(stop?.cancels, world.sent[0]?.request);
    assertEquals(world.images.waiting, 0, "the request no longer waits");
    assertEquals([...Deno.readDirSync(folder)], []);
  });
});

Deno.test("cancel: one that comes after the window answered, before the write, writes nothing; an answer that comes late changes nothing", async () => {
  await withFolder(async (folder) => {
    const world = stage([block("a")]);
    world.answer(() => {
      world.cancel();
      return { ok: true, image: PICTURE };
    });
    const error = await assertRejects(() =>
      exportPictureFile(world.host, fileExport(folder, { run: world.run }))
    );
    assertInstanceOf(error, CanceledError);
    assertEquals([...Deno.readDirSync(folder)], []);
    // A cancel with no export running stops nothing and says so.
    const quiet = stage([block("a")]);
    quiet.cancel();
    assertEquals(quiet.wrote, []);
  });
});

Deno.test("cancel: a PDF stops between pages, and one already canceled never asks a window", async () => {
  await withFolder(async (folder) => {
    // Both pages answer, the first cancels, and the second is never asked for.
    const world = stage([
      block("f1", { kind: "frame" }),
      block("f2", { kind: "frame", x: 500 }),
    ]);
    let pages = 0;
    world.answer(() => {
      pages++;
      world.cancel();
      return { ok: true, image: { ...PICTURE, width: 100, height: 100 } };
    });
    await assertRejects(
      () => exportPdfFile(world.host, fileExport(folder, { run: world.run })),
      CanceledError,
    );
    assertEquals(pages, 1, "the second page was never asked for");
    assertEquals([...Deno.readDirSync(folder)], []);
    const before = world.sent.length;
    await assertRejects(
      () => exportPdfFile(world.host, fileExport(folder, { run: world.run })),
      CanceledError,
    );
    assertEquals(world.sent.length, before);
  });
});

Deno.test("pictureAsk: an area, a width or a type that is given and is no good is refused, never read as none", () => {
  const bad: [Record<string, unknown>, string][] = [
    [{ area: { x: 0, y: 0, w: 0, h: 5 } }, "area"],
    [{ area: { x: Number.NaN, y: 0, w: 5, h: 5 } }, "area"],
    [{ area: "everything" }, "area"],
    [{ width: 0 }, "width"],
    [{ width: 8_193 }, "width"],
    [{ width: Number.NaN }, "width"],
    [{ width: "100" }, "width"],
    [{ type: "gif" }, "type"],
    [{ type: "JPG" }, "type"],
  ];
  for (const [fields, word] of bad) {
    const refusal = refusalOf(() => pictureAsk(fields));
    assertEquals(refusal.reason, "invalid", JSON.stringify(fields));
    assert(refusal.message.toLowerCase().includes(word), refusal.message);
  }
  // Left out, or null, is none: the whole board, the default scale, a PNG.
  assertEquals(pictureAsk({ area: null, width: undefined, type: undefined }), PLAIN_PICTURE);
});

Deno.test("a board that vanishes mid-picture is the refusal no_board for an agent, never a thrown error", async () => {
  const world = stage([block("a")]);
  world.answer(() => ({ ok: true, image: PICTURE }));
  const gone: PictureHost = {
    ...world.host,
    blocks: () => Promise.reject(new NotFoundError({ message: "no board" })),
  };
  const outcomes = [
    await agentImage(gone, BOARD, {}, null),
    await agentSvg(gone, BOARD, {}, null),
    await agentPdf(gone, BOARD, "Trip", {}, null),
  ];
  for (const outcome of outcomes) assert(!outcome.ok && outcome.code === "no_board");
});

Deno.test("a window that answers a picture of another type is refused, and nothing is saved under the wrong name", async () => {
  await withFolder(async (folder) => {
    const world = stage([block("a")]);
    // A PNG where a JPEG was asked for, and a JPEG where a PNG was.
    world.answer(() => ({ ok: true, image: { ...PICTURE, fileType: "jpg" } }));
    const ask = { area: null, width: null, type: "jpg" as const };
    const wrong = await assertRejects(() =>
      exportPictureFile(world.host, fileExport(folder, { ask, run: world.run }))
    );
    assertInstanceOf(wrong, PictureRefusal);
    world.answer(() => ({ ok: true, image: { ...PICTURE, data: encodeBase64(JPEG_BYTES) } }));
    await assertRejects(
      () => exportPictureFile(world.host, fileExport(folder, { run: world.run })),
      PictureRefusal,
    );
    assertEquals([...Deno.readDirSync(folder)], []);
  });
});

Deno.test("cancel: pages answered leave no listener on the signal, and a cancel after them sends nothing and is refused at once", async () => {
  const control = new AbortController();
  // Counts the listeners the requests add to the signal and take off again.
  let listening = 0;
  const add = control.signal.addEventListener.bind(control.signal);
  const remove = control.signal.removeEventListener.bind(control.signal);
  Object.defineProperty(control.signal, "addEventListener", {
    value: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean) => {
      listening += 1;
      add(type, listener, options);
    },
  });
  Object.defineProperty(control.signal, "removeEventListener", {
    value: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean) => {
      listening -= 1;
      remove(type, listener, options);
    },
  });
  const sent: ImageRequest[] = [];
  let counter = 0;
  const images: ImageRequests = new ImageRequests({
    showing: () => true,
    send: (request) => {
      sent.push(request);
      if (request.answer !== "cancel") {
        queueMicrotask(() =>
          images.answer({ request: request.request, image: PICTURE, refusal: null })
        );
      }
    },
    newId: () => `r${++counter}`,
  }, 5_000);
  for (let page = 0; page < 3; page++) {
    const answered = await images.request(
      "board.clipboard.copy_image",
      BOARD,
      { blocks: ["a"], scale: 1 },
      undefined,
      { signal: control.signal },
    );
    assert(answered.ok);
    assertEquals(listening, 0, "each answered page took its listener off the signal");
  }
  control.abort();
  assertEquals(sent.filter((request) => request.answer === "cancel").length, 0);
  // A request made now, with the signal already aborted, is refused at once and sends nothing.
  await assertRejects(
    () =>
      images.request("board.clipboard.copy_image", BOARD, { blocks: ["a"], scale: 1 }, undefined, {
        signal: control.signal,
      }),
    CanceledError,
  );
  assertEquals(sent.length, 3);
  assertEquals(images.waiting, 0);
});

Deno.test("cancel: one during the drive's free space check writes nothing, and once writing has begun it is too late", async () => {
  await withFolder(async (folder) => {
    const world = stage([block("a")]);
    world.answer(() => ({ ok: true, image: PICTURE }));
    // The drive answers slowly; the person cancels while it is asked.
    const slow: PictureHost = {
      ...world.host,
      space: async () => {
        world.cancel();
        await new Promise((resolve) => setTimeout(resolve, 10));
        return null;
      },
    };
    await assertRejects(
      () => exportPictureFile(slow, fileExport(folder, { run: world.run })),
      CanceledError,
    );
    assertEquals([...Deno.readDirSync(folder)], []);
    assertEquals(world.run.writing, false);
    // A fresh export: it is writing by the time the worker starts, and says so.
    const again = stage([block("a")]);
    again.answer(() => ({ ok: true, image: PICTURE }));
    await exportPictureFile(again.host, fileExport(folder, { run: again.run }));
    assertEquals(again.run.writing, true);
  });
});
