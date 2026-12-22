/// <reference lib="dom" />
/**
 * @module
 * Adding pictures in a story (#176, ADR-0117), standing in for Windows' Open dialog: Image and
 * Ctrl+Shift+K "choose" two pictures drawn on the spot (pictureFixtures.ts), and they go through
 * the app's own `addPictures`, stored by their content as the vault stores them, added to the fake
 * board in one change and shown at once from the bytes at hand.
 */
import { messageText } from "../../packages/app/src/boardMessage.ts";
import { bytesToHex } from "@notorious/common";
import { type BoardScene, type Point } from "@notorious/canvas";
import { type ImageAsset, readImageHeader } from "@notorious/model/blocks";

import { addPictures, type PictureAdding } from "../../packages/app/src/pictureAdd.ts";
import { newItemId } from "../../packages/app/src/edits.ts";
import { visibleRect } from "../../packages/app/src/startView.ts";
import type { FakeBoard } from "./fakeBoard/fakeBoard.ts";
import type { FakeVault } from "./fakeVault.ts";
import { fixturePicture } from "./pictureFixtures.ts";
import type { BoardPort } from "../../packages/app/src/pageCommands/pageCommandTypes.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { FormatError } from "@notorious/validation/errors";

/**
 * The two pictures a story's Open dialog chooses: a wide one and a tall one.
 */
export const CHOSEN_PICTURES: readonly ImageAsset[] = Object.freeze([
  Object.freeze({ asset: `${"7a".repeat(32)}.png`, width: 1600, height: 900 }),
  Object.freeze({ asset: `${"3c".repeat(32)}.png`, width: 600, height: 900 }),
]);

/**
 * A picture file's blob as the vault names it: the SHA-256 of its bytes and its extension.
 */
export async function stored(bytes: Uint8Array): Promise<ImageAsset> {
  const header = readImageHeader(bytes);
  if (!header.ok) throw new FormatError({ message: header.message });
  const hash = bytesToHex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)),
    ),
  );
  return { asset: `${hash}.png`, width: header.width, height: header.height };
}

/**
 * How a story adds pictures and notes: stored by content, run on the fake board, in the view on
 * screen, selected, and each picture shown at once from the bytes at hand.
 */
export function harnessAdding(
  scene: BoardScene,
  fake: FakeBoard,
  vault: FakeVault,
): PictureAdding {
  return {
    store: stored,
    run: (calls) => Promise.resolve(fake.run(calls)),
    view: () => visibleRect(scene.camera, scene.viewport),
    newId: () => newItemId("b"),
    select: (ids) => fake.select(ids),
    say: (message) => fake.say(messageText(message)),
    prime: (image, bytes) => vault.prime(image, bytes),
  };
}

/**
 * Adds the two chosen pictures centered on `at`, or the middle of the view, as the app does.
 */
export async function addChosenPictures(
  scene: BoardScene,
  fake: FakeBoard,
  vault: FakeVault,
  at: Point | null,
): Promise<void> {
  const files = await Promise.all(
    CHOSEN_PICTURES.map(async (picture, index) => ({
      name: `Photo ${index + 1}.png`,
      bytes: await fixturePicture(picture),
    })),
  );
  await addPictures(files, at, harnessAdding(scene, fake, vault));
}

/**
 * Replaces `block`'s picture with the tall chosen picture, as the app's Replace does once the Open
 * dialog has chosen it (#180, ADR-0124): stored by its content, shown at once, and the image
 * changed in one edit.
 */
export async function replaceWithChosen(
  fake: FakeBoard,
  vault: FakeVault,
  block: string,
): Promise<void> {
  const tall = CHOSEN_PICTURES[1];
  if (tall === undefined) return;
  const bytes = await fixturePicture(tall);
  const image = await stored(bytes);
  vault.prime(image, bytes);
  fake.run([{ command: "board.image.replace", input: { id: block, image } }]);
}

/**
 * The image actions of a story's board (ADR-0124, ADR-0482): crop mode takes the image from the
 * selection as the app does, Replace takes the picture the Open dialog "chose", and the clipboard,
 * Save picture as and Copy picture only say what they were asked.
 */
export function harnessImageActions(
  scene: BoardScene,
  fake: FakeBoard,
  vault: FakeVault,
): BoardPort["images"] {
  return {
    crop: (block) => {
      const image = scene.block(block)?.image;
      if (image === undefined) return;
      fake.select([]);
      useBoardStore.getState().setCamera(scene.camera);
      useBoardStore.getState().setCropping({ block, asset: image.asset });
    },
    replace: (block) => void replaceWithChosen(fake, vault, block),
    replaceFromClipboard: () => fake.say("Replace image with the clipboard's"),
    save: () => fake.say("Save picture as"),
    copyPicture: () => fake.say("Copied the picture"),
    altText: (block) => {
      if (block !== undefined) fake.altText?.open(block);
    },
  };
}
