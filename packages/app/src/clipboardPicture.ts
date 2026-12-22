/// <reference lib="dom" />
/**
 * @module
 * The picture on the system clipboard (#180, ADR-0124), for Ctrl+Shift+R, which replaces the
 * selected image's picture with it. The clipboard is read through the browser's asynchronous
 * clipboard, which asks the person the first time; a clipboard holding no picture, or one the
 * browser will not read, answers none. What is read is still told by its bytes when it is used.
 */
import { MAX_IMAGE_FILE } from "@notorious/model/blocks";
import { translate } from "./language.ts";
import { ignoreExpected } from "@notorious/validation/errors";
import type { PictureFile } from "./pictureAdd.ts";

/**
 * The part of the asynchronous clipboard read here, so tests stand in for it.
 */
export interface PictureClipboard {
  read(): Promise<readonly ClipboardItemLike[]>;
}

/**
 * One item of the clipboard: its types, and its data of a type.
 */
export interface ClipboardItemLike {
  readonly types: readonly string[];
  getType(type: string): Promise<Blob>;
}

/**
 * The first picture on the clipboard, read only as far as the picture limit and a byte, or null
 * when it holds none or cannot be read.
 */
export async function clipboardPicture(clipboard: PictureClipboard): Promise<PictureFile | null> {
  try {
    for (const item of await clipboard.read()) {
      const type = item.types.find((each) => each.startsWith("image/"));
      if (type === undefined) continue;
      const blob = await item.getType(type);
      const bytes = new Uint8Array(await blob.slice(0, MAX_IMAGE_FILE + 1).arrayBuffer());
      return { name: translate("pic.clipboard"), bytes };
    }
  } catch (error) {
    // Refused or unreadable (a DOMException), or a page with no clipboard to read (a TypeError):
    // the same as no picture.
    ignoreExpected(error, DOMException, TypeError);
  }
  return null;
}
