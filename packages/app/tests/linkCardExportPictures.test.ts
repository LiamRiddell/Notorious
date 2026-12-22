/**
 * @module
 * The pictures an export paints on its link cards (#1881): read only while Link previews is on,
 * always in `cached` mode so an export never makes the device fetch, each address once and only
 * for cards with room for a picture inside the part painted; a read that fails, an answer with no
 * picture and bytes that are not the picture they say are a card with no picture and a typed error
 * in the log; and every picture is let go once the export is painted.
 */
import { assert, assertEquals, assertFalse, assertStrictEquals } from "@std/assert";
import {
  FALLBACK_THEME,
  type ImageSource,
  type PaintedPicture,
  type SceneBlock,
} from "@notorious/canvas";
import { LINK_CARD_PICTURE_HEIGHT, LINK_CARD_SIZE, NO_STYLE } from "@notorious/model/blocks";
import type { LinkPreviewView } from "@notorious/protocol/linkPreview";
import type { EmbedPictureType } from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { bytesToBase64 } from "../src/base64.ts";
import {
  bridgeExportPictures,
  EXPORT_PICTURE_READS,
  type ExportPicture,
  type ExportPicturePorts,
  paintHeld,
  pictureAddresses,
  picturesAgree,
  withLinkCardPictures,
} from "../src/linkCardExportPictures.ts";

/**
 * The first bytes of a PNG 2 by 1: its signature and its header chunk.
 */
const PNG = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
  0,
  13,
  0x49,
  0x48,
  0x44,
  0x52,
  0,
  0,
  0,
  2,
  0,
  0,
  0,
  1,
  8,
  6,
  0,
  0,
  0,
]);

/**
 * A link card at `href`, tall enough for a picture unless `short`.
 */
function card(id: string, href: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "linkCard",
    x: 0,
    y: 0,
    w: LINK_CARD_SIZE.w,
    h: LINK_CARD_PICTURE_HEIGHT,
    title: "",
    text: "",
    href,
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A kept preview whose picture is `bytes`, said to be `type`.
 */
function kept(bytes: Uint8Array = PNG, type: EmbedPictureType = "image/png"): LinkPreviewView {
  return {
    title: "Ferries",
    description: "",
    site: "example.com",
    picture: { type, width: 2, height: 1, data: bytesToBase64(bytes) },
    fetched: 0,
  };
}

/**
 * Ports over a stand-in core: every read's address and mode kept, every picture made and let go
 * counted, and at most how many reads ran at once.
 */
function ports(answer: (href: string) => LinkPreviewView | null | Error, on = true) {
  const reads: string[] = [];
  const released: string[] = [];
  let running = 0, most = 0;
  // Each read waits a turn, so reads running at once overlap and are counted.
  const port: ExportPicturePorts = {
    on: () => on,
    read: async (href) => {
      reads.push(href);
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 0));
      running--;
      const given = answer(href);
      if (given instanceof Error) throw given;
      return given;
    },
    // Every picture decodes to the same bitmap, its release counted by type.
    decode: (_bytes, type): Promise<ExportPicture> =>
      Promise.resolve({
        image: BITMAP,
        width: 2,
        height: 1,
        release: () => void released.push(type),
      }),
  };
  return { port, reads, released, most: () => most };
}

const BITMAP = await createImageBitmap(new ImageData(2, 1));

/**
 * A source of `blocks`.
 */
function source(blocks: readonly SceneBlock[], pictures?: ImageSource["pictures"]): ImageSource {
  return pictures === undefined
    ? { blocks, paths: [], theme: FALLBACK_THEME }
    : { blocks, paths: [], theme: FALLBACK_THEME, pictures };
}

/**
 * The errors logged while `run` runs, as their lines.
 */
async function logged(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const undo = routeErrorLog((line) => void lines.push(line));
  try {
    await run();
  } finally {
    undo();
  }
  return lines;
}

Deno.test("link export pictures: a card is painted with the picture this device keeps", async () => {
  const { port, reads, released } = ports(() => kept());
  const held = await withLinkCardPictures(source([card("a", "https://example.com/a")]), port);
  const block = held.source.blocks[0];
  assert(block !== undefined);
  assertStrictEquals(held.source.pictures?.(block)?.image, BITMAP);
  assertEquals(reads, ["https://example.com/a"]);
  held.release();
  assertEquals(released, ["image/png"], "let go once painted");
});

Deno.test("link export pictures: previews off reads nothing at all", async () => {
  const { port, reads } = ports(() => kept(), false);
  const given = source([card("a", "https://example.com/a")]);
  const held = await withLinkCardPictures(given, port);
  assertStrictEquals(held.source, given);
  assertEquals(reads, [], "no request leaves the page");
});

Deno.test("link export pictures: every read is cached, so an export never fetches", async () => {
  const modes: string[] = [];
  const bridge = {
    command: <Answer>(
      name: string,
      input: Readonly<Record<string, unknown>>,
      answer: Schema<Answer>,
    ): Promise<Answer> => {
      modes.push(`${name} ${String(input["mode"])}`);
      const read = check(answer, { preview: null });
      return read.ok
        ? Promise.resolve(read.value)
        : Promise.reject(new Error(read.problem.message));
    },
  };
  const port = bridgeExportPictures(bridge, () => true);
  await withLinkCardPictures(source([card("a", "https://example.com/a")]), port);
  assertEquals(modes, ["app.link.preview cached"]);
});

Deno.test("link export pictures: each address once, only cards with room, inside the area", () => {
  const blocks = [
    card("a", "https://example.com/a"),
    card("b", "https://example.com/a", { x: 400 }),
    card("c", "https://example.com/c", { h: LINK_CARD_SIZE.h }),
    card("d", "https://example.com/d", { x: 2_000 }),
    card("e", "", {}),
    card("f", "https://example.com/f", { kind: "sticky" }),
  ];
  assertEquals(pictureAddresses(blocks), ["https://example.com/a", "https://example.com/d"]);
  assertEquals(pictureAddresses(blocks, { x: 0, y: 0, w: 1_000, h: 1_000 }), [
    "https://example.com/a",
  ]);
  assertEquals(pictureAddresses([]), []);
});

Deno.test("link export pictures: no card's read fails the export, each failure is logged", async () => {
  const answers: Record<string, LinkPreviewView | null | Error> = {
    "https://example.com/none": null,
    "https://example.com/bare": { ...kept(), picture: null },
    "https://example.com/fails": new Error("the core stopped"),
    "https://example.com/damaged": kept(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])),
    "https://example.com/lies": kept(PNG, "image/jpeg"),
  };
  const { port } = ports((href) => answers[href] ?? null);
  const blocks = Object.keys(answers).map((href, index) => card(`c${index}`, href));
  const painted: ImageSource[] = [];
  const lines = await logged(async () => {
    painted.push((await withLinkCardPictures(source(blocks), port)).source);
  });
  assertEquals(lines.length, 3, "the failed read, the damaged bytes and the lying type");
  assert(lines.some((line) => line.includes("FormatError")), lines.join("\n"));
  const pictured = painted[0];
  for (const block of blocks) assertEquals(pictured?.pictures?.(block) ?? null, null);
});

Deno.test("link export pictures: a diagram's picture is still handed over", async () => {
  const diagram: PaintedPicture = { image: BITMAP, width: 9, height: 9 };
  const other = card("m", "", { kind: "mermaid" });
  const { port } = ports(() => kept());
  const held = await withLinkCardPictures(
    source(
      [card("a", "https://example.com/a"), other],
      (block) => block.id === "m" ? diagram : null,
    ),
    port,
  );
  assertStrictEquals(held.source.pictures?.(other), diagram);
});

Deno.test("link export pictures: at most a few reads at once for a thousand cards", async () => {
  const blocks = Array.from(
    { length: 1_000 },
    (_, index) => card(`c${index}`, `https://example.com/${index}`, { x: index * 400 }),
  );
  const { port, reads, most, released } = ports(() => kept());
  const held = await withLinkCardPictures(source(blocks), port);
  assertEquals(reads.length, 1_000);
  assert(most() <= EXPORT_PICTURE_READS, `ran ${most()} at once`);
  held.release();
  assertEquals(released.length, 1_000, "every picture let go");
  held.release();
  assertEquals(released.length, 1_000, "a second release lets nothing go twice");
});

Deno.test("link export pictures: hostile addresses are only ever looked up", async () => {
  const hostile = ["__proto__", "constructor", "javascript:alert(1)", "x".repeat(100_000)];
  const { port, reads } = ports(() => null);
  const held = await withLinkCardPictures(
    source(hostile.map((href, index) => card(`h${index}`, href))),
    port,
  );
  assertEquals(reads, hostile, "each handed to the core, which checks it");
  for (const block of held.source.blocks) assertEquals(held.source.pictures?.(block) ?? null, null);
  assertFalse(Object.hasOwn(Object.prototype, "polluted"));
});

Deno.test("link export pictures: bytes agree with their type only when the header says so", () => {
  assert(picturesAgree(PNG, "image/png"));
  assertFalse(picturesAgree(PNG, "image/jpeg"));
  assertFalse(picturesAgree(new Uint8Array(), "image/png"));
  assertFalse(picturesAgree(PNG, "__proto__"));
});

Deno.test("link export pictures: a PDF page's tile is painted through the held pictures of the cards inside its area", async () => {
  // The board's wiring (boardController.ts): an agent picture request, which the PDF export
  // sends for each page's tile with its area, is painted by `paintHeld` over `withLinkCardPictures`
  // for that area, and the pictures are let go once the tile is painted.
  const { port, reads, released } = ports(() => kept());
  const blocks = [
    card("inside", "https://example.com/inside"),
    card("outside", "https://example.com/outside", { x: 5_000 }),
  ];
  const whole = source(blocks);
  const seen: (string | null)[] = [];
  const painted = await paintHeld(
    withLinkCardPictures(whole, port, { x: 0, y: 0, w: 1_000, h: 1_000 }),
    whole,
    (pictured) => {
      for (const block of pictured.blocks) {
        seen.push(pictured.pictures?.(block) === null ? null : block.id);
      }
      return Promise.resolve("tile");
    },
  );
  assertEquals(painted, "tile");
  assertEquals(reads, ["https://example.com/inside"], "only the card inside the area is read");
  assertEquals(seen, ["inside", null], "the card outside the area has no picture");
  assertEquals(released, ["image/png"], "let go once the tile is painted");
});

Deno.test("link export pictures: a tile and a copied picture are painted with them, from the board's own wiring", async () => {
  const controller = await Deno.readTextFile(
    new URL("../src/boardController/boardControllerParts.ts", import.meta.url),
  );
  // The PDF's tiles (agent pictures with their area) and Copy as image both hold the pictures.
  assert(controller.includes("...this.linkPictures.painting,"));
  assert(controller.includes("withPictures: (source) => this.linkPictures.hold(source)"));
  const exports = await Deno.readTextFile(
    new URL("../src/linkCardExportPictures.ts", import.meta.url),
  );
  assert(
    /const png: LinkPictureExports\["png"\] = \(source, scale, area, signal = null\) =>\s+paintHeld\(\s+withLinkCardPictures\(source, ports\(\), area\)/
      .test(exports),
  );
});
