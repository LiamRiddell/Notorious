/**
 * @module
 * An asset's label file (ADR-0404 §3): the name, title and source address a person gave a file,
 * kept in a write-once file of its own, `assets/labels/<random id>`, sealed in an encrypted vault
 * like every other file, and never in the registry's history. A rename writes a new label file
 * and points the registry at it, so erase can remove a name by removing files, which no Loro
 * history can do.
 *
 * The file is JSON, `{ "format": 1, "name": "...", "title": "...", "source": "..." }`, at most
 * `MAX_LABEL_BYTES`. Reading is lenient about fields a newer build adds and strict about size:
 * a file past the limit, or one that is not this format's JSON, is refused by name.
 */
import { FormatError } from "@notorious/validation/errors";
import { withoutHiddenCharacters } from "@notorious/protocol";

/**
 * The label file format this build writes and reads.
 */
export const LABEL_FORMAT = 1;

/**
 * The largest label file read: 8 KiB.
 */
export const MAX_LABEL_BYTES = 8 * 1024;

/**
 * The longest name a label keeps, in characters.
 */
export const MAX_LABEL_NAME = 255;

/**
 * The longest title a label keeps.
 */
export const MAX_LABEL_TITLE = 500;

/**
 * The longest source address a label keeps.
 */
export const MAX_LABEL_SOURCE = 2_048;

/**
 * The folder label files live in, inside the registry's folder.
 */
export const LABELS_FOLDER = "assets/labels";

/**
 * What a label holds.
 */
export interface AssetLabel {
  readonly name: string;
  readonly title?: string;
  readonly source?: string;
}

/**
 * A label file that cannot be read, with the reason.
 */
export class AssetLabelError extends FormatError {
  constructor(message: string, options: { readonly cause?: unknown } = {}) {
    super({ code: "asset.label-unreadable", message, cause: options.cause });
    this.name = "AssetLabelError";
  }
}

/**
 * A label's fields cleaned: hidden characters out and each cut to its limit. A name that cleans
 * to nothing reads as "Untitled file", so every asset has something to show.
 */
export function cleanLabel(label: AssetLabel): AssetLabel {
  const name = withoutHiddenCharacters(String(label.name ?? ""), MAX_LABEL_NAME).trim();
  const title = label.title === undefined
    ? undefined
    : withoutHiddenCharacters(String(label.title), MAX_LABEL_TITLE);
  const source = label.source === undefined
    ? undefined
    : withoutHiddenCharacters(String(label.source), MAX_LABEL_SOURCE);
  return {
    name: name === "" ? "Untitled file" : name,
    ...(title === undefined || title === "" ? {} : { title }),
    ...(source === undefined || source === "" ? {} : { source }),
  };
}

/**
 * A label file's bytes.
 */
export function encodeLabel(label: AssetLabel): Uint8Array {
  const clean = cleanLabel(label);
  const bytes = new TextEncoder().encode(JSON.stringify({ format: LABEL_FORMAT, ...clean }));
  // The limits above keep a label well inside the file limit, even at four bytes a character.
  if (bytes.byteLength > MAX_LABEL_BYTES) throw new AssetLabelError("the label is too long");
  return bytes;
}

/**
 * A text field of a parsed label, or undefined.
 */
function ownText(value: object, key: string): string | undefined {
  const field: unknown = Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined;
  return typeof field === "string" ? field : undefined;
}

/**
 * Reads a label file, refusing one past the limit, one that is not UTF-8 JSON of this format,
 * and one from a newer format.
 */
export function decodeLabel(bytes: Uint8Array): AssetLabel {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_LABEL_BYTES) {
    throw new AssetLabelError("the label file is larger than any label");
  }
  let value: unknown;
  // Bytes that are not UTF-8 JSON are refused with what failed as the cause.
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    throw new AssetLabelError("the label file is not readable", { cause: error });
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AssetLabelError("the label file is not a label");
  }
  const format: unknown = Object.hasOwn(value, "format") ? Reflect.get(value, "format") : null;
  if (format !== LABEL_FORMAT) {
    throw new AssetLabelError(
      typeof format === "number" && format > LABEL_FORMAT
        ? "the label file was made by a newer Notorious"
        : "the label file is not a label",
    );
  }
  const name = ownText(value, "name");
  if (name === undefined) throw new AssetLabelError("the label file has no name");
  const title = ownText(value, "title");
  const source = ownText(value, "source");
  return cleanLabel({
    name,
    ...(title === undefined ? {} : { title }),
    ...(source === undefined ? {} : { source }),
  });
}
