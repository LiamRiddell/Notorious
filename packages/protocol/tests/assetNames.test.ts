/**
 * @module
 * The names a picture and a row's file are pointed at by (#1985, ADR-0486): the registry asset's
 * id and the extension of the file's format, or a blob name an older board kept. Every other
 * spelling is refused wherever a name is read, and the id comes out of a name only when the name
 * is the first form.
 */
import { assert, assertEquals } from "@std/assert";
import {
  IMAGE_ASSET_PATTERN,
  imageFormatOf,
  isPictureAsset,
  ROW_FILE_ASSET_PATTERN,
  rowFileExtension,
} from "../module.ts";

const ID = "01JB8Q0000000000000000ABCD";
const BLOB = "ab".repeat(32);

Deno.test("asset names: a picture's name is a registry id or a legacy blob, with a picture extension", () => {
  for (const name of [`${ID}.png`, `${ID}.jpg`, `${ID}.svg`, `${BLOB}.webp`]) {
    assert(IMAGE_ASSET_PATTERN.test(name), name);
    assert(isPictureAsset(name), name);
  }
  assertEquals(imageFormatOf(`${ID}.jpg`), "jpeg");
  assertEquals(imageFormatOf(`${BLOB}.gif`), "gif");
  const refused = [
    `${ID}.exe`,
    `${ID}.pdf`,
    `${ID}`,
    `${ID}.`,
    `${ID.toLowerCase()}.png`,
    `${ID.slice(1)}.png`,
    `${ID}0.png`,
    `${ID}.png.exe`,
    `../${ID}.png`,
    `${ID}.png\n`,
    `${BLOB.toUpperCase()}.png`,
    "",
    "x.png",
  ];
  // Every spelling that is no name is refused, and names no format.
  for (const name of refused) {
    assert(!IMAGE_ASSET_PATTERN.test(name), JSON.stringify(name));
    assertEquals(imageFormatOf(name), null);
  }
});

Deno.test("asset names: a picture's extension says it is one, on either form of name", () => {
  assert(isPictureAsset(`${ID}.png`) && isPictureAsset(`${BLOB}.png`));
  assert(!isPictureAsset(`${ID}.pdf`) && !isPictureAsset(`${BLOB}.pdf`));
});

Deno.test("asset names: a row file's name is a registry id or a legacy blob, with a kind the vault keeps", () => {
  for (const name of [`${ID}.pdf`, `${ID}.csv`, `${ID}.png`, `${BLOB}.mp4`]) {
    assert(ROW_FILE_ASSET_PATTERN.test(name), name);
    assert(rowFileExtension(name) !== null, name);
  }
  assertEquals(rowFileExtension(`${ID}.pdf`), "pdf");
  for (const name of [`${ID}.exe`, `${ID}`, `${ID.toLowerCase()}.pdf`, `${ID}.pdf.exe`, "x.pdf"]) {
    assert(!ROW_FILE_ASSET_PATTERN.test(name), name);
    assertEquals(rowFileExtension(name), null);
  }
});
