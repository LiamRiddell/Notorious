/**
 * @module
 * What the board does for one image's picture (ADR-0124, ADR-0482): Replace with a file or with the
 * clipboard's picture, Save picture as and Copy picture. The controller hands this the few things
 * it reaches the board and the core through, so none of it grows the controller. Each action names
 * an image, or with none the one selected image, and says in the status line, in plain words, why it
 * cannot run: no image, a locked one, a clipboard with no picture, a file that is no picture.
 *
 * ```mermaid
 * flowchart LR
 *   NAMED["named: the image asked for, or the one selected"] --> REPLACE["replaceWith, replaceFromClipboard: image.store, board.image.replace"]
 *   NAMED --> SAVE["save: the Save dialog, app.image.file.save"]
 *   NAMED --> COPY["copy: the original as a PNG on the clipboard"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { plainName, type SceneBlock } from "@notorious/canvas";
import { blockDefinition, readImageHeader } from "@notorious/model/blocks";
import type { ImageAsset } from "@notorious/protocol";
import { NotSupportedError } from "@notorious/validation/errors";
import { bytesToBase64Sliced } from "./base64.ts";
import { bridgePictureLoader } from "./bridgePictures.ts";
import type { Bridge } from "./bridge.ts";
import { BROWSER_CLIPBOARD } from "./boardClipboard.ts";
import { clipboardPicture, type PictureClipboard } from "./clipboardPicture.ts";
import { copyPictureWords, pictureAsPng } from "./copyPicture.ts";
import { saveDialogOf, saveImageFile } from "./editorFiles.ts";
import { translate } from "./language.ts";
import type { PictureFile } from "./pictureAdd.ts";
import { savePicture } from "./savePicture.ts";
import type { CommandCall } from "./edits.ts";

/**
 * What the actions reach the board and the core through.
 */
export interface PictureActionParts {
  readonly board: () => string;
  readonly bridge: () => Pick<Bridge, "call">;
  block(id: string): SceneBlock | undefined;
  selection(): readonly string[];
  say(message: BoardMessage): void;
  /**
   * Runs command calls as one change; whether they were applied.
   */
  run(calls: readonly CommandCall[]): Promise<boolean>;
  /**
   * Shows a picture just kept from the bytes at hand.
   */
  prime(image: ImageAsset, bytes: Uint8Array): void;
}

/**
 * The image actions of one board.
 */
export class PictureActions {
  readonly #parts: PictureActionParts;

  constructor(parts: PictureActionParts) {
    this.#parts = parts;
  }

  /**
   * The image block `id` names, or with none the one selected block when it is an image, else
   * undefined: what a key or the palette means by "the image".
   */
  named(id: string | undefined): SceneBlock | undefined {
    const [only, second] = this.#parts.selection();
    const wanted = id ?? (second === undefined ? only : undefined);
    const block = wanted === undefined ? undefined : this.#parts.block(wanted);
    return block !== undefined && blockDefinition(block.kind)?.fields.image === true
      ? block
      : undefined;
  }

  /**
   * The image to describe: the image named, or the one selected, or none after saying so.
   */
  imageToDescribe(id: string | undefined): SceneBlock | undefined {
    const image = this.named(id);
    if (image === undefined) this.#parts.say(failure(translate("pic.selectToDescribe")));
    return image;
  }

  /**
   * Replaces `block`'s picture with `file`'s (ADR-0124): read by its bytes, kept in the vault and
   * shown at once, the image keeping its corner and width, as one change. A file that is no
   * picture is refused by name in the status line. Answers whether it was replaced.
   */
  async replaceWith(block: string, file: PictureFile): Promise<boolean> {
    const header = readImageHeader(file.bytes);
    const name = plainName(file.name) || "The file";
    if (!header.ok) {
      this.#parts.say(failure(`${name}: ${header.message}`));
      return false;
    }
    let image: ImageAsset;
    try {
      image = await this.#parts.bridge().call("image.store", {
        data: await bytesToBase64Sliced(file.bytes),
      });
    } catch (error) {
      this.#parts.say(
        failure(`${name}: ${error instanceof Error ? error.message : "it could not be kept"}`),
      );
      return false;
    }
    this.#parts.prime(image, file.bytes);
    return await this.#parts.run([{ command: "board.image.replace", input: { id: block, image } }]);
  }

  /**
   * Replaces the one selected image's picture with the picture on the clipboard (Ctrl+Shift+R,
   * ADR-0124), or says why not.
   */
  async replaceFromClipboard(clipboard: PictureClipboard = navigator.clipboard): Promise<void> {
    const block = this.named(undefined);
    if (block === undefined) return this.#parts.say(failure(translate("pic.selectToReplace")));
    if (block.locked) return this.#parts.say(failure(translate("pic.unlock")));
    const picture = await clipboardPicture(clipboard);
    if (picture === null) return this.#parts.say(failure(translate("pic.noClipboardImage")));
    await this.replaceWith(block.id, picture);
  }

  /**
   * Saves an image's original picture outside the vault (#1896): Windows' Save dialog asks where,
   * and the core writes the file there, never replacing one.
   */
  async save(id: string | undefined): Promise<void> {
    const bridge = this.#parts.bridge();
    await savePicture(this.named(id), {
      choose: saveDialogOf(bridge),
      save: (place) => saveImageFile(bridge, this.#parts.board(), place),
      say: (message) => this.#parts.say(message),
    });
  }

  /**
   * Puts an image's original picture on the clipboard as a picture (#1896), not the block as the
   * board shows it. The clipboard is asked at once, inside the key press, and filled when the
   * picture has been read from the vault; one that cannot be read or drawn is said, never lost.
   */
  async copy(id: string | undefined): Promise<void> {
    const said = copyPictureWords();
    const image = this.named(id)?.image;
    if (image === undefined) return this.#parts.say(failure(said.select));
    const loaded = bridgePictureLoader(this.#parts.bridge())(image).then((bytes) =>
      pictureAsPng(bytes, image.asset, image)
    );
    // A picture that cannot be read or drawn is a failed write to the clipboard, which says so.
    const png = loaded.catch((error) => {
      if (!(error instanceof Error)) throw error;
      throw new NotSupportedError({ message: "the picture could not be made a PNG", part: "page" });
    });
    const written = await BROWSER_CLIPBOARD.writeImage(png);
    this.#parts.say(written ? said.copied : failure(said.failed));
  }
}
