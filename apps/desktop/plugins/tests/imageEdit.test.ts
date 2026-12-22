/**
 * @module
 * Cropping, replacing and describing an image (#180, ADR-0124): a crop keeps the picture where it
 * is on the board and makes the box the part it shows, and null shows it whole again; a replace
 * keeps the top left corner and the width, follows the new picture's proportions, drops the crop
 * and clears the alt text; alt text replaces the whole text; and each refuses a block that is not
 * an image, one not on the board and a crop that reaches past the picture.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { IMAGE_CROP, InputError } from "@notorious/protocol";
import { check } from "@notorious/validation";
import {
  IMAGES_COMMANDS,
  planAltText,
  planCrop,
  planReplace,
} from "@notorious/plugin-images/commands";
import { CommandError, createRegistry } from "@notorious/commands";

/**
 * A 400 by 300 photo's picture.
 */
const PHOTO = Object.freeze({ asset: `${"5e".repeat(32)}.jpg`, width: 400, height: 300 });

/**
 * A board with image `p` drawn at its picture's size at 100, 100, alt text set, and a note.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({
    id: "p",
    kind: "image",
    x: 100,
    y: 100,
    w: 400,
    h: 300,
    image: PHOTO,
    text: "Team photo",
  });
  made.addBlock({ id: "n", kind: "note", x: 0, y: 600, w: 320, h: 180 });
  return made;
}

/**
 * Applies planned edits to a board the way the server does, for the fields a picture edit sets.
 */
function apply(target: Board, operations: ReturnType<typeof planCrop>): void {
  for (const operation of operations) {
    if (operation.action === "picture") target.setPicture(operation.id, operation.image);
    else if (operation.action === "move") target.moveBlock(operation.id, operation.x, operation.y);
    else if (operation.action === "resize") {
      target.resizeBlock(operation.id, operation.w, operation.h);
    } else if (operation.action === "delete") {
      target.deleteText(operation.id, operation.at, operation.length);
    } else if (operation.action === "insert") {
      target.insertText(operation.id, operation.at, operation.text);
    }
  }
}

Deno.test("image crop: the picture stays put and the box becomes the part it shows", () => {
  const target = board();
  // The right half cut away, from the image drawn a pixel to a unit.
  apply(target, planCrop({ id: "p", rect: { x: 0, y: 0, w: 0.5, h: 1 } }, target));
  const cropped = target.block("p");
  assertEquals([cropped?.x, cropped?.y, cropped?.w, cropped?.h], [100, 100, 200, 300]);
  assertEquals(cropped?.image?.crop, { x: 0, y: 0, w: 0.5, h: 1 });
  // Cropped again to the middle of the original: still where the picture is.
  apply(target, planCrop({ id: "p", rect: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } }, target));
  const middle = target.block("p");
  assertEquals([middle?.x, middle?.y, middle?.w, middle?.h], [200, 175, 200, 150]);
  // Null shows the whole picture again, where it always was.
  apply(target, planCrop({ id: "p", rect: null }, target));
  const whole = target.block("p");
  assertEquals([whole?.x, whole?.y, whole?.w, whole?.h], [100, 100, 400, 300]);
  assertEquals(whole?.image, PHOTO, "the original untouched, no crop kept");
});

Deno.test("image crop: an image drawn at half size crops at half size", () => {
  const target = board();
  target.resizeBlock("p", 200, 150);
  apply(target, planCrop({ id: "p", rect: { x: 0.5, y: 0, w: 0.5, h: 1 } }, target));
  const cropped = target.block("p");
  assertEquals([cropped?.x, cropped?.w, cropped?.h], [200, 100, 150]);
});

Deno.test("image replace: same top left and width, the new proportions, no crop, no alt text", () => {
  const target = board();
  apply(target, planCrop({ id: "p", rect: { x: 0, y: 0, w: 0.5, h: 1 } }, target));
  const square = { asset: `${"9a".repeat(32)}.png`, width: 1000, height: 1000 };
  apply(target, planReplace({ id: "p", image: square }, target));
  const replaced = target.block("p");
  assertEquals([replaced?.x, replaced?.y, replaced?.w, replaced?.h], [100, 100, 200, 200]);
  assertEquals(replaced?.image, square);
  assertEquals(replaced?.text, "", "the old picture's description goes");
  // A 400 by 300 image replaced by a square one is 400 by 400, as the issue's check says.
  const fresh = board();
  apply(fresh, planReplace({ id: "p", image: square }, fresh));
  assertEquals([fresh.block("p")?.w, fresh.block("p")?.h], [400, 400]);
});

Deno.test("image alt text: the whole text replaced; the same text changes nothing", () => {
  const target = board();
  apply(target, planAltText({ id: "p", text: "The team at the offsite" }, target));
  assertEquals(target.block("p")?.text, "The team at the offsite");
  assertEquals(planAltText({ id: "p", text: "The team at the offsite" }, target), []);
  apply(target, planAltText({ id: "p", text: "" }, target));
  assertEquals(target.block("p")?.text, "");
  // Markup and zero-width characters are kept as plain text.
  apply(target, planAltText({ id: "p", text: "<b>a</b>​" }, target));
  assertEquals(target.block("p")?.text, "<b>a</b>​");
});

Deno.test("hostile: a crop past the picture, a note, a missing block and prototype names are refused", () => {
  const target = board();
  const code = (run: () => unknown) => {
    try {
      run();
      return "";
    } catch (error) {
      return error instanceof CommandError ? error.reason : "thrown";
    }
  };
  // A note, a missing block and prototype names are refused by name.
  assertEquals(code(() => planCrop({ id: "n", rect: null }, target)), "bad_block");
  assertEquals(code(() => planReplace({ id: "ghost", image: PHOTO }, target)), "missing");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(code(() => planAltText({ id: word, text: "x" }, target)), "missing", word);
  }
  const bad: unknown[] = [
    { x: 0.6, y: 0, w: 0.5, h: 1 },
    { x: -0.1, y: 0, w: 0.5, h: 1 },
    { x: 0, y: 0, w: 0, h: 1 },
    { x: 0, y: 0, w: 1, h: Number.NaN },
    { x: 0, y: 0, w: 1 },
    "0,0,1,1",
  ];
  for (const rect of bad) assert(!check(IMAGE_CROP, rect).ok, JSON.stringify(rect));
  const command = createRegistry([IMAGES_COMMANDS]).edit("board.image.crop");
  assert(command !== undefined);
  for (const rect of bad) {
    assertThrows(() => command.input.read({ id: "p", rect }, "input"), InputError);
  }
  const alt = createRegistry([IMAGES_COMMANDS]).edit("board.image.alt_text");
  assert(alt !== undefined);
  assertThrows(() => alt.input.read({ id: "p", text: "x".repeat(1_001) }, "input"), InputError);
});

Deno.test("image crop: a circle keeps a square of the picture, its shape stored with the crop (#1896)", () => {
  const target = board();
  // 300 of the 400 pixels across by all 300 down, the middle square, as the Circle preset makes it.
  const rect = { x: 0.125, y: 0, w: 0.75, h: 1, shape: "circle" as const };
  apply(target, planCrop({ id: "p", rect }, target));
  const cropped = target.block("p");
  assertEquals([cropped?.x, cropped?.y, cropped?.w, cropped?.h], [150, 100, 300, 300]);
  assertEquals(cropped?.image?.crop, rect);
  // Cropped again with no shape, the rectangle comes back; null shows the whole picture.
  apply(target, planCrop({ id: "p", rect: { x: 0, y: 0, w: 0.5, h: 0.5 } }, target));
  assertEquals(target.block("p")?.image?.crop?.shape, undefined);
  apply(target, planCrop({ id: "p", rect: { ...rect } }, target));
  apply(target, planCrop({ id: "p", rect: null }, target));
  assertEquals(target.block("p")?.image, PHOTO, "no crop and no shape kept");
});

Deno.test("hostile: a circle over a part that is not square, and any other shape, are refused by name (#1896)", () => {
  const target = board();
  const refusal = (run: () => unknown) => {
    try {
      run();
      return "";
    } catch (error) {
      return error instanceof CommandError ? error.reason : "thrown";
    }
  };
  const wide = { x: 0, y: 0, w: 1, h: 0.5, shape: "circle" as const };
  assertEquals(refusal(() => planCrop({ id: "p", rect: wide }, target)), "invalid");
  // A square to within two pixels is a circle; one 10 pixels off is not.
  const near = { x: 0, y: 0, w: 0.75, h: 1, shape: "circle" as const };
  assertEquals(refusal(() => planCrop({ id: "p", rect: near }, target)), "");
  assertEquals(
    refusal(() => planCrop({ id: "p", rect: { ...near, w: 0.775 } }, target)),
    "invalid",
  );
  const command = createRegistry([IMAGES_COMMANDS]).edit("board.image.crop");
  assert(command !== undefined);
  const base = { x: 0, y: 0, w: 0.75, h: 1 };
  for (
    const shape of [
      "ellipse",
      "Circle",
      "",
      " circle",
      "__proto__",
      "constructor",
      1,
      null,
      {},
      [],
      "<script>",
    ]
  ) {
    assert(!check(IMAGE_CROP, { ...base, shape }).ok, JSON.stringify(shape));
    assertThrows(
      () => command.input.read({ id: "p", rect: { ...base, shape } }, "input"),
      InputError,
    );
  }
  assert(check(IMAGE_CROP, { ...base, shape: "circle" }).ok);
  assert(check(IMAGE_CROP, base).ok, "no shape reads as the rectangle");
});
