/**
 * @module
 * Saving an image's original picture outside the vault (#1896): the Save dialog's name is the
 * image's own, cleaned and given the picture's kind; the core is asked to write the original only
 * where the person chose; a canceled dialog writes and says nothing; every refusal is said in plain
 * words with the file's name; and a name a hostile image carries never reaches the dialog as a path,
 * a device or a hidden character.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { pictureFileName, type PictureSaving, savePicture } from "../src/savePicture.ts";
import type { SaveRequest } from "../src/plugins/boardFiles.ts";

/**
 * A picture blob name with the extension `extension`.
 */
function asset(extension: string): string {
  return `${"ab".repeat(32)}.${extension}`;
}

/**
 * An image as saving reads it.
 */
function image(title: string, extension = "png") {
  return { id: "b1", kind: "image", title, image: { asset: asset(extension) } };
}

/**
 * A saving whose dialog answers `place`, recording what it was asked and what was said.
 */
function saving(
  place: { folder: string; fileName: string } | null | Error,
  written = "Plan.png",
): { saving: PictureSaving; asked: SaveRequest[]; saved: unknown[]; said: string[] } {
  const asked: SaveRequest[] = [];
  const saved: unknown[] = [];
  const said: string[] = [];
  return {
    asked,
    saved,
    said,
    saving: {
      choose: (request) => {
        asked.push(request);
        return place instanceof Error ? Promise.reject(place) : Promise.resolve(place);
      },
      save: (input) => {
        saved.push(input);
        return Promise.resolve({ folder: "C:\\Pictures", written: [written] });
      },
      say: (message) => void said.push(messageText(message)),
    },
  };
}

Deno.test("save picture: the dialog starts with the image's name in the picture's own kind", () => {
  assertEquals(pictureFileName(image("Site plan.png")), "Site plan.png");
  // A picture named for another kind is saved as what it is.
  assertEquals(pictureFileName(image("scan.pdf", "jpg")), "scan.jpg");
  assertEquals(pictureFileName(image("Site plan", "webp")), "Site plan.webp");
  assertEquals(pictureFileName(image("photo.jpeg", "jpg")), "photo.jpeg");
  // No name is the word for an image.
  assertEquals(pictureFileName(image("")), "Image.png");
  assertEquals(pictureFileName(image("   ")), "Image.png");
});

/**
 * Whether a character may be in a file name Windows takes: no path or reserved character, no
 * control, zero-width or direction character.
 */
function allowed(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  const hidden = code <= 0x1f || (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e);
  return !hidden && !'\\/:*?"<>|'.includes(character);
}

Deno.test("hostile: a name with a path, a device, a hidden character or script is a plain file name", () => {
  for (
    const title of [
      "..\\..\\Windows\\system32\\evil.png",
      "../../etc/passwd",
      "C:\\Users\\example\\photo.png",
      "CON.png",
      "nul",
      "<script>alert(1)</script>.png",
      "photo\u202egnp.exe",
      "zero\u200bwidth.png",
      "a".repeat(10_000),
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const name = pictureFileName(image(title));
    assert(name.endsWith(".png"), title);
    assert([...name].every((character) => allowed(character)), title);
    assert(name.length <= 200, title);
    assertFalse(/^(?:con|nul|prn|aux)\./i.test(name), `${title} is no device name`);
  }
});

Deno.test("save picture: the person's place goes to the core and the file written is said", async () => {
  const run = saving({ folder: "C:\\Pictures", fileName: "Plan.png" });
  assertEquals(await savePicture(image("Plan.png"), run.saving), true);
  assertEquals(run.asked.length, 1);
  assertEquals(run.asked[0]?.fileName, "Plan.png");
  assertEquals(run.asked[0]?.extension, "png");
  assertEquals(run.asked[0]?.typeName, "PNG picture");
  assertEquals(run.saved, [{ block: "b1", folder: "C:\\Pictures", fileName: "Plan.png" }]);
  assertEquals(run.said, ["Saved Plan.png"]);
});

Deno.test("save picture: a canceled dialog writes nothing and says nothing", async () => {
  const run = saving(null);
  assertEquals(await savePicture(image("Plan.png"), run.saving), false);
  assertEquals(run.saved, []);
  assertEquals(run.said, []);
});

Deno.test("save picture: no image, no dialog and a refusal each say why in plain words", async () => {
  const none = saving(null);
  assertEquals(await savePicture(undefined, none.saving), false);
  assertEquals(none.said, ["Select one image to save"]);
  const bare = saving(null);
  assertEquals(await savePicture({ id: "n", kind: "note", title: "x" }, bare.saving), false);
  assertEquals(bare.said, ["Select one image to save"]);
  const said: string[] = [];
  const noDialog: PictureSaving = {
    choose: null,
    save: () => Promise.reject(new Error("never asked")),
    say: (message) => void said.push(messageText(message)),
  };
  assertEquals(await savePicture(image("Plan.png"), noDialog), false);
  assertEquals(said.length, 1);
  assert(said[0]?.includes("Save dialog"));
  // The core refuses (a picture still syncing, a full disk): said with the name, nothing thrown.
  const refused = saving({ folder: "C:\\Pictures", fileName: "Plan.png" });
  const failing: PictureSaving = {
    ...refused.saving,
    save: () => Promise.reject(new Error("That board no longer holds this image")),
  };
  assertEquals(await savePicture(image("Plan.png"), failing), false);
  assertEquals(refused.said, [
    "Plan.png could not be saved: That board no longer holds this image",
  ]);
  assertEquals(
    await savePicture(image("Plan.png"), {
      ...refused.saving,
      save: () => Promise.reject(new Error("The disk is full")),
    }),
    false,
  );
  assertEquals(refused.said.at(-1), "Plan.png could not be saved: The disk is full");
});
