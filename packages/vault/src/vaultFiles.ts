/**
 * @module
 * The vault's files on boards and in table rows (ADR-0117, #1411, #1985): a picture's original
 * file and a row's file, each checked again from its bytes and stored as an asset of the vault's
 * registry (ADR-0435), once by its content (the same bytes dropped twice are one asset, which both
 * blocks name), and read back only when its bytes still match their name. A block names its asset
 * as `<registry id>.<extension>` (ADR-0486); a board made before the registry names a blob
 * `<sha256>.<extension>`, which is still read from `blobs/` and never written.
 */
import { ArgumentError, IOError, NotFoundError } from "@notorious/validation/errors";
import { readImageHeader, readRowFile, rowFileName } from "@notorious/model/blocks";
import {
  IMAGE_EXTENSIONS,
  type ImageAsset,
  imageFormatOf,
  type RowFile,
  rowFileExtension,
} from "@notorious/protocol";
import { StorageMissingError, type VaultStorage } from "@notorious/storage";
import { getBlob } from "./blobs.ts";
import type { VaultAssets } from "./vaultAssets.ts";
import { checkFile, registryIdOf } from "@notorious/model";

/**
 * A picture the vault would not store or read, with the reason a person can be shown (ADR-0117).
 */
export class ImageRefused extends ArgumentError {
  constructor(message: string) {
    super({ code: "vault.image-refused", message });
    this.name = "ImageRefused";
  }
}

/**
 * A file a table's row is given that the vault would not store or read, with the reason a person
 * can be shown (#1411, ADR-0331).
 */
export class RowFileRefused extends ArgumentError {
  constructor(message: string) {
    super({ code: "vault.file-refused", message });
    this.name = "RowFileRefused";
  }
}

/**
 * True when a write failed for want of space.
 */
export function isDiskFull(message: string): boolean {
  return /no space|disk full|not enough space|os error (?:112|28)\b/i.test(message);
}

/**
 * The refusal a person reads when a row's file could not be written for want of space (#1411),
 * or null for any other failure, which goes on as it is.
 */
export function fullDriveRefusal(error: unknown): IOError | null {
  if (!isDiskFull(error instanceof Error ? error.message : String(error))) return null;
  return new IOError({
    message: "There isn't enough space on the vault's drive to keep this file. " +
      "Free some space and attach it again",
    part: "vault-worker",
    cause: error,
  });
}

/**
 * Who stores a file the page or an agent gave the core, as the registry records it: the person.
 */
function stored(name: string) {
  return { name, addedBy: "person", project: null, added: Date.now() };
}

/**
 * Stores a picture's original file as an asset once (ADR-0117, ADR-0486), after reading its
 * header: a file that is not a picture Notorious shows, or is past its limits, is refused with
 * the reason and nothing is written. Answers the name a block points at, `<id>.<extension>`, and
 * the picture's size; the same bytes stored again answer the asset that already holds them.
 */
export async function putImageFile(
  assets: VaultAssets,
  given: Uint8Array,
  onReplaced: (aside: string) => void = () => {},
): Promise<ImageAsset> {
  // The copy checked is the copy written (#1685).
  const bytes = given instanceof Uint8Array ? given.slice() : given;
  // The strict checks first (#1665): a picture that is also another kind of file is refused.
  const strict = checkFile(bytes);
  if (!strict.ok) throw new ImageRefused(strict.message);
  const header = readImageHeader(bytes);
  if (!header.ok) throw new ImageRefused(header.message);
  const extension = IMAGE_EXTENSIONS[header.format];
  const asset = await assets.storeFile(bytes, stored(`Picture.${extension}`), onReplaced);
  return { asset: `${asset.id}.${extension}`, width: header.width, height: header.height };
}

/**
 * What the file functions read a vault through: its storage, for a blob an older board kept, and
 * its asset registry.
 */
export interface FileSource {
  readonly storage: VaultStorage;
  assets(): Promise<VaultAssets>;
}

/**
 * A picture's original file by the name a block points at: an asset of the registry (its bytes
 * checked against their keyed name and sniffed again, and refused unless they are a picture the
 * page may draw), or a blob an older board kept (checked against its name again).
 */
export async function getImageFile(vault: FileSource, asset: string): Promise<Uint8Array> {
  if (imageFormatOf(asset) === null) throw new ImageRefused("not an image's name");
  const id = registryIdOf(asset);
  if (id === null) return await getBlob(vault.storage, asset);
  const file = await (await vault.assets()).readFile(id);
  if (!file.picture) throw new ImageRefused("not a picture");
  return file.bytes;
}

/**
 * Stores a file a table's row is given as an asset once (#1411, ADR-0331, ADR-0486), after
 * reading its kind again from its bytes and its name: a file past 100 MB, a picture its header
 * refuses, a kind the vault does not keep or bytes that are not the kind the name says are refused
 * with the reason and nothing is written. Answers the file as a row names it: its asset name
 * (`<id>.<extension>`), its cleaned name, its size and a picture's size in pixels.
 */
export async function putRowFile(
  assets: VaultAssets,
  given: Uint8Array,
  name: string,
  onReplaced: (aside: string) => void = () => {},
): Promise<RowFile> {
  // The copy checked is the copy written (#1685).
  const bytes = given instanceof Uint8Array ? given.slice() : given;
  const kind = readRowFile(name, bytes);
  if (!kind.ok) throw new RowFileRefused(kind.message);
  const cleaned = rowFileName(name, kind.extension);
  let asset: string;
  try {
    asset = (await assets.storeFile(bytes, stored(cleaned), onReplaced)).id;
  } catch (error) {
    // A full drive is said plainly: nothing is attached, and the person can try again.
    throw fullDriveRefusal(error) ?? error;
  }
  return {
    asset: `${asset}.${kind.extension}`,
    name: cleaned,
    bytes: bytes.length,
    ...(kind.width === undefined ? {} : { width: kind.width }),
    ...(kind.height === undefined ? {} : { height: kind.height }),
  };
}

/**
 * A row's file by the name a block points at: an asset of the registry, or a blob an older board
 * kept, checked against the name again; refused for a name that is no row file's, and for bytes
 * changed since they were stored. A file this vault does not hold (one still syncing) is refused
 * with a NotFoundError saying so.
 */
export async function getRowFile(vault: FileSource, asset: string): Promise<Uint8Array> {
  if (rowFileExtension(asset) === null) throw new RowFileRefused("not a row file's name");
  const id = registryIdOf(asset);
  if (id !== null) return (await (await vault.assets()).readFile(id)).bytes;
  try {
    return await getBlob(vault.storage, asset);
  } catch (error) {
    // A collaborator's file still on its way is said as such; any other failure goes on.
    if (!(error instanceof StorageMissingError)) throw error;
    throw new NotFoundError({
      message: "This file hasn't reached this vault yet; try again once it has synced",
      context: { what: "file" },
      cause: error,
    });
  }
}
