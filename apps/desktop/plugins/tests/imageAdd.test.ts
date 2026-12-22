/**
 * @module
 * `board.image.add` (#176, ADR-0117): an image of a stored picture centered on a point, at the
 * width asked for or the picture's own size within 1,000 units, its height always following the
 * picture's proportions and neither side under 16; its alt text, caption, frame and turn carried
 * through; and a picture, a size or alt text that is not an image's refused by name.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { InputError } from "@notorious/protocol";
import {
  imagePlacedSize,
  IMAGES_COMMANDS,
  planImageAdd,
  planMatchSize,
  planSize,
} from "@notorious/plugin-images/commands";
import { CommandError, createRegistry, UNKNOWN_PLACE } from "@notorious/commands";

/**
 * A 4,000 by 3,000 photo's picture.
 */
const PHOTO = Object.freeze({ asset: `${"5e".repeat(32)}.jpg`, width: 4000, height: 3000 });

Deno.test("image add: the picture's own size within 1,000 units, or the width asked for", () => {
  assertEquals(imagePlacedSize(PHOTO), { w: 1000, h: 750 });
  assertEquals(imagePlacedSize({ width: 640, height: 480 }), { w: 640, h: 480 });
  assertEquals(imagePlacedSize(PHOTO, 400), { w: 400, h: 300 });
  // A 1 by 1 picture at the smallest; a sliver keeps its proportions above 16 on both sides.
  assertEquals(imagePlacedSize({ width: 1, height: 1 }), { w: 16, h: 16 });
  assertEquals(imagePlacedSize({ width: 100, height: 20_000 }, 1), { w: 16, h: 3200 });
  assertEquals(imagePlacedSize({ width: 20_000, height: 100 }, 1), { w: 3200, h: 16 });
  // Never past the board's largest side.
  const huge = imagePlacedSize({ width: 100, height: 20_000 }, 1e6);
  assert(huge.h <= 1e6 && huge.w >= 16, JSON.stringify(huge));
});

Deno.test("image add: centered on its point, with its alt text, caption, frame and turn", () => {
  const [add] = planImageAdd(
    { id: "p", image: PHOTO, x: 100, y: 50, w: 400, text: "Gate", title: "Kyoto", rotation: 15 },
    UNKNOWN_PLACE,
  );
  assert(add?.action === "add");
  assertEquals(add.block, {
    id: "p",
    kind: "image",
    x: -100,
    y: -100,
    w: 400,
    h: 300,
    image: PHOTO,
    text: "Gate",
    title: "Kyoto",
    rotation: 15,
  });
  const board = Board.create();
  board.addBlock(add.block);
  assertEquals(board.block("p")?.image, PHOTO);
});

Deno.test("hostile: board.image.add refuses a picture, a size or alt text that is not an image's", () => {
  const command = createRegistry([IMAGES_COMMANDS]).edit("board.image.add");
  assert(command !== undefined);
  const input = (fields: Record<string, unknown>) => ({
    id: "p",
    image: PHOTO,
    x: 0,
    y: 0,
    ...fields,
  });
  assertEquals(command.input.read(input({}), "input"), input({}));
  // A picture that names a path or no size, a size that is none, alt text or a caption past their
  // limits, a field the command takes none of, and prototype words.
  const refused: Record<string, unknown>[] = [
    { image: { ...PHOTO, asset: "../../photo.jpg" } },
    { image: { ...PHOTO, width: 0 } },
    { image: "photo.jpg" },
    { w: 0 },
    { w: Number.NaN },
    { x: 1e10 },
    { text: "x".repeat(1_001) },
    { title: "x".repeat(501) },
    { kind: "note" },
    ...PROTOTYPE_WORDS.map((word) => JSON.parse(`{"${word}": 1}`)),
  ];
  for (const fields of refused) {
    assertThrows(() => command.input.read(input(fields), "input"), InputError);
  }
  assert(command.description.includes("vault.image.store"));
});

Deno.test("image match size: every image after the first takes its width or height, keeping its own proportions", () => {
  const board = Board.create();
  const wide = { ...PHOTO, width: 1600, height: 900 };
  board.addBlock({ id: "a", kind: "image", x: 0, y: 0, w: 400, h: 300, image: PHOTO });
  board.addBlock({ id: "b", kind: "image", x: 500, y: 0, w: 320, h: 180, image: wide });
  board.addBlock({ id: "c", kind: "image", x: 900, y: 0, w: 400, h: 300, image: PHOTO });
  assertEquals(planMatchSize({ ids: ["a", "b", "c"], dimension: "width" }, board), [
    { action: "resize", id: "b", w: 400, h: 225 },
  ]);
  assertEquals(planMatchSize({ ids: ["a", "b"], dimension: "height" }, board), [
    { action: "resize", id: "b", w: 533, h: 300 },
  ]);
  // Matching the first to itself, or images already that size, changes nothing.
  assertEquals(planMatchSize({ ids: ["a", "c"], dimension: "width" }, board), []);
});

Deno.test("hostile: match size refuses a block that is not an image or not on the board", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "image", x: 0, y: 0, w: 400, h: 300, image: PHOTO });
  board.addBlock({ id: "n", kind: "note", x: 0, y: 400, w: 320, h: 180 });
  const refusal = (ids: string[]) => {
    try {
      planMatchSize({ ids, dimension: "width" }, board);
      return "";
    } catch (error) {
      return error instanceof CommandError ? error.reason : "thrown";
    }
  };
  assertEquals(refusal(["a", "n"]), "bad_block");
  assertEquals(refusal(["a", "ghost"]), "missing");
  for (const word of PROTOTYPE_WORDS) assertEquals(refusal(["a", word]), "missing", word);
  const command = createRegistry([IMAGES_COMMANDS]).edit("board.image.match_size");
  assert(command !== undefined);
  for (
    const input of [{ ids: ["a"], dimension: "width" }, { ids: ["a", "n"], dimension: "depth" }]
  ) {
    assertThrows(() => command.input.read(input, "input"), InputError);
  }
});

Deno.test("image size: original and half, about the middle, from the part a crop keeps (#1896)", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "image", x: 100, y: 100, w: 400, h: 300, image: PHOTO });
  const cropped = { ...PHOTO, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } };
  board.addBlock({ id: "b", kind: "image", x: 0, y: 0, w: 100, h: 75, image: cropped });
  // A 4,000 by 3,000 picture is 1,000 by 750 at its original size, about its middle.
  assertEquals(planSize({ ids: ["a"], size: "original" }, board), [
    { action: "resize", id: "a", w: 1000, h: 750 },
    { action: "move", id: "a", x: -200, y: -125 },
  ]);
  assertEquals(planSize({ ids: ["a"], size: "half" }, board), [
    { action: "resize", id: "a", w: 500, h: 375 },
    { action: "move", id: "a", x: 50, y: 63 },
  ]);
  // A crop's part is 2,000 by 1,500 pixels, 1,000 by 750 within the long side limit.
  assertEquals(planSize({ ids: ["b"], size: "original" }, board)[0], {
    action: "resize",
    id: "b",
    w: 1000,
    h: 750,
  });
  // An image already that size changes nothing; several images are one plan.
  board.addBlock({ id: "c", kind: "image", x: 0, y: 0, w: 1000, h: 750, image: PHOTO });
  assertEquals(planSize({ ids: ["c"], size: "original" }, board), []);
  assertEquals(planSize({ ids: ["a", "b"], size: "half" }, board).length, 4);
});

Deno.test("hostile: image size refuses a block that is not an image, one not on the board, and any other size", () => {
  // The plan refuses each block by name; the command refuses a size that is neither of the two.
  const board = Board.create();
  board.addBlock({ id: "a", kind: "image", x: 0, y: 0, w: 400, h: 300, image: PHOTO });
  board.addBlock({ id: "n", kind: "note", x: 0, y: 400, w: 320, h: 180 });
  const refusal = (ids: string[]) => {
    try {
      planSize({ ids, size: "half" }, board);
      return "";
    } catch (error) {
      return error instanceof CommandError ? error.reason : "thrown";
    }
  };
  assertEquals(refusal(["n"]), "bad_block");
  assertEquals(refusal(["ghost"]), "missing");
  for (const word of PROTOTYPE_WORDS) assertEquals(refusal([word]), "missing", word);
  const command = createRegistry([IMAGES_COMMANDS]).edit("board.image.size");
  assert(command !== undefined);
  for (
    const input of [
      { ids: [], size: "half" },
      { ids: ["a"], size: "quarter" },
      { ids: ["a"], size: 0.5 },
      { ids: ["a", "a"], size: "half" },
      { ids: ["a"] },
    ]
  ) {
    assertThrows(() => command.input.read(input, "input"), InputError);
  }
});
