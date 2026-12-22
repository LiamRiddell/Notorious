/**
 * @module
 * Saving an image's original picture outside the vault (#1896, ADR-0061): Download on the image's
 * bar and Save picture as in its menu. Windows' Save dialog asks where, its name filled in from the
 * image's name and the picture's own kind (a picture named `scan.pdf` is saved as `scan.png`);
 * the core writes the original file there, byte for byte and never replacing a file
 * (`app.image.file.save`). Copy picture makes the same original a picture on the clipboard. The
 * page never writes a file, and every refusal is said in the status line in plain words.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["Download, Save picture as"] --> DIALOG["Windows' Save dialog: name filled in"]
 *   DIALOG -->|"a place"| SAVE["app.image.file.save: the core writes the original"]
 *   DIALOG -->|"canceled"| NONE["nothing written"]
 *   SAVE --> SAID["Saved name.png, or why not"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { plainName } from "@notorious/canvas";
import { rowFileName, savedFileName } from "@notorious/model/blocks";
import { rowFileExtension } from "@notorious/protocol";
import type { SavedFiles, SaveDialog, SavePlace } from "./plugins/boardFiles.ts";
import { translate } from "./language.ts";

/**
 * The part of an image block saving needs: its id, its name and the picture it shows.
 */
export interface SavedImage {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly image?: { readonly asset: string } | undefined;
}

/**
 * What saving needs: Windows' Save dialog, or null where it cannot be shown, the core's writing
 * of the picture where the person chose, and the status line.
 */
export interface PictureSaving {
  readonly choose: SaveDialog | null;
  save(input: SavePlace & { readonly block: string }): Promise<SavedFiles>;
  say(message: BoardMessage): void;
}

/**
 * The longest a file name is shown in a message.
 */
const SHOWN_NAME = 60;

/**
 * A file's name as a message shows it: plain text, cut short.
 */
function shownName(name: string): string {
  const plain = plainName(name);
  return plain.length > SHOWN_NAME ? `${plain.slice(0, SHOWN_NAME - 1)}…` : plain;
}

/**
 * The name the Save dialog starts with for `image`: its name cleaned to a file name, with the
 * ending of the picture's own kind, or `Image.<ending>` for an image with no name.
 */
export function pictureFileName(image: SavedImage): string {
  const asset = image.image?.asset ?? "";
  const extension = rowFileExtension(asset) ?? "png";
  const named = image.title.trim() === "" ? translate("pic.defaultName") : image.title;
  return cutName(savedFileName(rowFileName(named, extension), asset));
}

/**
 * The most code units of a name the core writes (`app.image.file.save`).
 */
const MAX_SAVED_NAME = 200;

/**
 * `name` cut to what the core writes, its ending kept and no character cut in two.
 */
function cutName(name: string): string {
  if (name.length <= MAX_SAVED_NAME) return name;
  const dot = name.lastIndexOf(".");
  const ending = dot < 0 ? "" : name.slice(dot);
  let stem = "";
  for (const character of name.slice(0, dot < 0 ? name.length : dot)) {
    if (stem.length + character.length + ending.length > MAX_SAVED_NAME) break;
    stem += character;
  }
  return `${stem}${ending}`;
}

/**
 * Asks Windows' Save dialog where to save `image`'s original picture and has the core write it
 * there; says where it went, or why not (no image, no dialog, a refusal). Answers whether it was
 * saved. A canceled dialog is no refusal: nothing is written and nothing is said.
 */
export async function savePicture(
  image: SavedImage | undefined,
  saving: PictureSaving,
): Promise<boolean> {
  const asset = image?.image?.asset;
  if (image === undefined || asset === undefined) {
    saving.say(failure(translate("pic.selectToSave")));
    return false;
  }
  if (saving.choose === null) {
    saving.say(failure(translate("pic.noDialog")));
    return false;
  }
  const fileName = pictureFileName(image);
  const extension = rowFileExtension(asset) ?? "png";
  try {
    const place = await saving.choose({
      title: translate("pic.saveTitle"),
      startIn: null,
      fileName,
      extension,
      typeName: translate("pic.typeName", { extension: extension.toUpperCase() }),
    });
    if (place === null) return false;
    const result = await saving.save({ block: image.id, ...place });
    saving.say(translate("pic.saved", { name: shownName(result.written[0] ?? place.fileName) }));
    return true;
  } catch (error) {
    // The core's refusal (a picture still syncing, a full disk, a name it will not write) is said
    // with the file's name; any other failure is the caller's to hand to the watchdog.
    if (!(error instanceof Error)) throw error;
    saving.say(
      failure(translate("pic.notSaved", { name: shownName(fileName), reason: error.message })),
    );
    return false;
  }
}
