/**
 * @module
 * What a picture is, as the model keeps it whatever plugin owns the kind that shows one (#176,
 * ADR-0117, ADR-0388): the size it is shown at, the part a crop shows, where its original goes in
 * an export, its Markdown alt text and how a JSON Canvas node carries one; the schema step that
 * brought pictures; and an image, a kind this model does not know until the images plugin's model
 * part joins (ADR-0368), kept byte for byte by a model that never joined it: loaded, saved, merged
 * and exported with nothing changed, its picture still named, so the vault keeps its file.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  blockDefinition,
  canvasImage,
  croppedSize,
  IMAGE_FOLDER,
  imageExportPath,
  imageSizeWithin,
  markdownAlt,
  MAX_ORIGINAL_SIDE,
} from "../blocks.ts";
import { Board, CrdtDocument, exportBoard, picturesOf } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A photo's picture: a PNG blob 4,000 by 3,000 pixels.
 */
const PHOTO = Object.freeze({ asset: `${"ab".repeat(32)}.png`, width: 4000, height: 3000 });

Deno.test("picture: its size within a long side, scaled down and never under 16", () => {
  assertEquals(imageSizeWithin(PHOTO, MAX_ORIGINAL_SIDE), { w: 1000, h: 750 });
  assertEquals(imageSizeWithin({ width: 640, height: 480 }, MAX_ORIGINAL_SIDE), { w: 640, h: 480 });
  // A 1 by 1 picture at the smallest a picture is shown; a sliver keeps its long side.
  assertEquals(imageSizeWithin({ width: 1, height: 1 }, MAX_ORIGINAL_SIDE), { w: 16, h: 16 });
  assertEquals(imageSizeWithin({ width: 100, height: 20_000 }, MAX_ORIGINAL_SIDE), {
    w: 16,
    h: 1000,
  });
});

Deno.test("picture: a crop's size is the part shown, at least a pixel each way", () => {
  assertEquals(croppedSize(PHOTO), { width: 4000, height: 3000 });
  assertEquals(croppedSize({ ...PHOTO, crop: { x: 0.25, y: 0.5, w: 0.5, h: 0.25 } }), {
    width: 2000,
    height: 750,
  });
  assertEquals(croppedSize({ ...PHOTO, crop: { x: 0, y: 0, w: 0, h: 0 } }), {
    width: 1,
    height: 1,
  });
});

Deno.test("picture: an export names its original in the images folder", () => {
  assertEquals(IMAGE_FOLDER, "images");
  assertEquals(imageExportPath(PHOTO), `images/${PHOTO.asset}`);
});

Deno.test("picture: Markdown alt text stays text, whatever it holds", () => {
  assertEquals(markdownAlt("](javascript:alert(1))"), "\\](javascript:alert(1))");
  assertEquals(markdownAlt("a\nb\t c"), "a b c");
  assertEquals(markdownAlt("<script>x</script>"), "\\<script\\>x\\</script\\>");
  assertEquals(markdownAlt("!["), "\\!\\[");
  assertEquals(markdownAlt("   "), "");
});

Deno.test("hostile: a JSON Canvas picture that is not a picture's reads as none", () => {
  assertEquals(canvasImage({ ...PHOTO }), PHOTO);
  const values = VALUE_EDGES.filter((value) => typeof value !== "bigint");
  const hostile = [
    ...values,
    { ...PHOTO, asset: "../../etc/passwd" },
    { ...PHOTO, width: 0 },
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: PHOTO })),
  ];
  for (const value of hostile) assertEquals(canvasImage(value), undefined, typeof value);
});

/**
 * Plants an image as the images plugin's definition writes one: its place, its size, its picture,
 * its alt text and its caption.
 */
function plantImage(board: Board, id: string): void {
  const stored = loroOf(board.document).getMap("blocks").setContainer(id, new LoroMap());
  stored.set("kind", "image");
  stored.set("x", 100);
  stored.set("y", 100);
  stored.set("w", 400);
  stored.set("h", 300);
  stored.set("image", { ...PHOTO, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } });
  stored.set("title", "Kyoto, 2024");
  board.commit("an image");
}

/**
 * What a block's map holds, as plain data.
 */
function storedOf(board: Board, id: string): unknown {
  const stored = loroOf(board.document).getMap("blocks").get(id);
  assert(stored instanceof LoroMap, `${id} is kept`);
  return stored.toJSON();
}

/**
 * The same document, read back from a snapshot as another replica reads it.
 */
function reloaded(board: Board): Board {
  const document = CrdtDocument.create();
  document.import(board.document.exportSnapshot());
  return Board.open(document);
}

Deno.test("an image is kept byte for byte by a model its plugin's part never joined", () => {
  assertEquals(blockDefinition("image"), undefined, "the image's definition is its plugin's");
  const board = Board.create();
  board.addBlock({ id: "note-1", kind: "note", x: 0, y: 0, w: 320, h: 200 });
  board.addBlock({ id: "sticky-1", kind: "sticky", x: 600, y: 0, w: 220, h: 200 });
  plantImage(board, "image-1");
  const before = storedOf(board, "image-1");
  const once = board.document.exportCanonicalSnapshot();
  const opened = reloaded(board);
  assertEquals(opened.block("image-1"), undefined, "left out of what the board reads");
  assertEquals(opened.document.exportCanonicalSnapshot(), once, "a load and a save change nothing");
  // An export of the board leaves it out and changes nothing stored.
  const exported = { name: "B", blocks: [...opened.blocks().values()], connectors: [] };
  assertEquals(picturesOf(exported.blocks), []);
  assertEquals(exportBoard({ ...exported, results: new Map() }, "canvas").length, 1);
  // An edit to another block, and a merge with a replica that moved one, keep it as it was.
  opened.moveBlock("note-1", 500, 600);
  opened.commit("move a note");
  const other = CrdtDocument.create();
  other.import(opened.document.exportSince(null));
  const replica = Board.open(other);
  replica.moveBlock("sticky-1", 1, 2);
  replica.commit("move");
  opened.document.import(replica.document.exportSince(opened.document.version()));
  const kept = storedOf(reloaded(opened), "image-1");
  assertEquals(kept, before, "kind, place, picture and caption survive");
  // Its picture is still named, so the vault's file of it is kept and comes back with the plugin.
  assert(typeof kept === "object" && kept !== null);
  assertEquals(Reflect.get(kept, "image"), { ...PHOTO, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } });
  assertEquals(opened.block("sticky-1")?.x, 1);
});
