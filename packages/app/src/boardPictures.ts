/**
 * @module
 * The pictures a board's images show (#176, ADR-0117). An image holds only its picture's blob
 * name; the first time a board shows one, the page reads the file from the vault through the core,
 * decodes a copy for the canvas and makes a `blob:` address for the close-up card, and every image
 * showing that picture then carries the same look (`ScenePicture`), so it is read and decoded once.
 * At most three pictures are read at a time, so a board of 500 never floods the bridge. A picture
 * the vault does not hold yet (a collaborator's, still on its way) is asked for again later, a
 * little less often each time; one the webview cannot show stays failed. Closing the board lets
 * every address and copy go.
 *
 * A table shown as cards shows its rows' covers (#1411) the same way: each cover is read and
 * decoded once, as an image's picture is, and the table carries the looks of all its covers
 * (`covers`), one object while none of them changes, so a cover that loads draws its table again
 * and nothing else.
 */
import {
  LOADING_PICTURE,
  type PictureBitmap,
  type SceneBlock,
  type ScenePicture,
  type TableCovers,
} from "@notorious/canvas";
import {
  blockDefinition,
  type ImageAsset,
  rowCover,
  type TableData,
  tableLayout,
} from "@notorious/model/blocks";
import { FormatError, ignoreExpected, NotFoundError } from "@notorious/validation/errors";
import { BridgeError } from "./bridge.ts";

/**
 * Reads the picture file of the vault an image names.
 */
export type PictureLoader = (image: ImageAsset) => Promise<Uint8Array>;

/**
 * A picture file decoded: the copy the canvas draws, the address the card shows the original
 * from, and the picture's average color (null when it could not be worked out).
 */
export interface DecodedPicture {
  readonly bitmap: PictureBitmap;
  readonly url: string;
  readonly color: number | null;
}

/**
 * Decodes a picture file the vault answered for `image`, or throws when it is not a picture the
 * webview can show.
 */
export type PictureDecoder = (bytes: Uint8Array, image: ImageAsset) => Promise<DecodedPicture>;

/**
 * Lets a picture's address and copy go.
 */
export type PictureRelease = (decoded: DecodedPicture) => void;

/**
 * Runs `callback` after `ms`, answering how to cancel it.
 */
export type PictureTimer = (callback: () => void, ms: number) => () => void;

/**
 * How many pictures are read at once.
 */
export const PICTURE_READS = 3;

/**
 * How long a picture the vault does not hold waits before it is asked for again, first.
 */
export const MISSING_RETRY_MS = 15_000;

/**
 * How many times a picture the vault does not hold is asked for again before the board waits for
 * it to be shown again.
 */
export const MISSING_RETRIES = 6;

/**
 * What the directory is given: how to read, decode and let go of a picture, how to wait, and who to
 * tell when a picture's look changed (it hears which picture).
 */
export interface PictureDirectoryOptions {
  readonly load: PictureLoader;
  readonly decode: PictureDecoder;
  readonly release: PictureRelease;
  readonly changed: (asset: string) => void;
  readonly later?: PictureTimer;
}

/**
 * Whether a block's kind shows a picture, by its definition, never its name.
 */
export function showsPicture(block: SceneBlock): block is SceneBlock & { image: ImageAsset } {
  return blockDefinition(block.kind)?.fields.image === true && block.image !== undefined;
}

/**
 * The side a cover is read as when its file names no size in pixels: the copy's longest side.
 */
const UNSIZED_COVER = 512;

/**
 * The covers of each table's data, worked out once per data object.
 */
const COVERS_OF = new WeakMap<TableData, readonly ImageAsset[]>();

/**
 * The pictures a table's rows show as their covers, each once, when it is shown as cards; none
 * for any other block, a table shown as a grid, or one with no covers.
 */
export function coversOf(block: SceneBlock): readonly ImageAsset[] {
  const table = block.table;
  if (table === undefined || blockDefinition(block.kind)?.fields.table !== true) return [];
  if (tableLayout(table) !== "cards") return [];
  const known = COVERS_OF.get(table);
  if (known !== undefined) return known;
  const assets = new Map<string, ImageAsset>();
  for (const row of table.rows) {
    const cover = rowCover(row);
    if (cover === undefined || assets.has(cover.asset)) continue;
    assets.set(cover.asset, {
      asset: cover.asset,
      width: cover.width ?? UNSIZED_COVER,
      height: cover.height ?? UNSIZED_COVER,
    });
  }
  const covers = Object.freeze([...assets.values()]);
  COVERS_OF.set(table, covers);
  return covers;
}

/**
 * A timer from `setTimeout`.
 */
const TIMEOUT: PictureTimer = (callback, ms) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

/**
 * The looks of the pictures one board shows, by blob name.
 */
export class PictureDirectory {
  readonly #options: PictureDirectoryOptions;
  readonly #later: PictureTimer;
  readonly #looks = new Map<string, ScenePicture>();
  readonly #decoded = new Map<string, DecodedPicture>();
  /**
   * The images showing each picture, by blob name, noted as blocks go through `decorate`, so a
   * picture that loads finds its images without a walk over the board (#1108). An id may outlive
   * its block or its picture; the next time its picture changes it is found out and dropped.
   */
  readonly #showing = new Map<string, Set<string>>();
  readonly #queue: ImageAsset[] = [];
  /**
   * The covers each table carried last, by block id, so a table whose covers' looks are the same
   * carries the same object and is not drawn again.
   */
  readonly #covers = new Map<string, TableCovers>();
  readonly #retries = new Map<string, { readonly tries: number; readonly cancel: () => void }>();
  #reading = 0;
  #closed = false;

  constructor(options: PictureDirectoryOptions) {
    this.#options = options;
    this.#later = options.later ?? TIMEOUT;
  }

  /**
   * The look of `image`'s picture now, the same object while nothing about it changes. The first
   * ask starts reading it.
   */
  look(image: ImageAsset): ScenePicture {
    const known = this.#looks.get(image.asset);
    if (known !== undefined) return known;
    this.#looks.set(image.asset, LOADING_PICTURE);
    this.#queue.push(image);
    this.#readNext();
    return LOADING_PICTURE;
  }

  /**
   * Shows `image`'s picture from bytes already at hand (a file the person just chose), so it is
   * never read back from the vault; a picture already shown or being read is left as it is.
   */
  prime(image: ImageAsset, bytes: Uint8Array): void {
    const known = this.#looks.get(image.asset);
    if (known !== undefined && known.state !== "missing") return;
    this.#looks.set(image.asset, LOADING_PICTURE);
    void this.#decode(image, bytes);
  }

  /**
   * The blocks with each image's picture on it; every other block, and the list itself when it
   * holds no image, as it is.
   */
  decorate<Block extends SceneBlock>(blocks: readonly Block[]): readonly Block[] {
    if (!blocks.some((block) => showsPicture(block) || block.table !== undefined)) return blocks;
    return blocks.map((block) => {
      if (showsPicture(block)) {
        this.#note(block.image.asset, block.id);
        return { ...block, picture: this.look(block.image) };
      }
      const covers = this.#coversFor(block);
      return covers === undefined ? block : { ...block, covers };
    });
  }

  /**
   * The looks of a table's covers now, the same object as the table carried last while none of
   * them changed, noting the table as showing each; undefined for a block with no covers shown.
   */
  #coversFor(block: SceneBlock): TableCovers | undefined {
    const assets = coversOf(block);
    if (assets.length === 0) {
      this.#covers.delete(block.id);
      return undefined;
    }
    const looks = new Map<string, ScenePicture>();
    for (const image of assets) {
      this.#note(image.asset, block.id);
      looks.set(image.asset, this.look(image));
    }
    const kept = this.#covers.get(block.id);
    if (kept !== undefined && sameLooks(kept, looks)) return kept;
    this.#covers.set(block.id, looks);
    return looks;
  }

  /**
   * The images showing the pictures `assets` whose look is no longer the one they carry, each with
   * its look now, found through the images noted for each picture and `blockOf`, which answers a
   * block as the board holds it now. Only those images are visited, however many blocks the board
   * has; an id whose block is gone, or shows another picture now, is dropped.
   */
  repicturedFor(
    assets: Iterable<string>,
    blockOf: (id: string) => SceneBlock | undefined,
  ): SceneBlock[] {
    const found = new Map<string, SceneBlock>();
    for (const asset of assets) {
      const ids = this.#showing.get(asset);
      if (ids === undefined) continue;
      for (const id of ids) {
        const block = blockOf(id);
        // A block gone is forgotten; one already found for another picture is found once.
        const again = block === undefined ? undefined : this.#repictured(block, asset, found);
        if (again === undefined) ids.delete(id);
        else if (again !== null) found.set(id, again);
      }
      if (ids.size === 0) this.#showing.delete(asset);
    }
    return [...found.values()];
  }

  /**
   * `block` with the look of picture `asset` it shows now, as an image's picture or a table's
   * cover: null when the look it carries is the one it shows (or it is among those `found`
   * already), undefined when it no longer shows that picture.
   */
  #repictured(
    block: SceneBlock,
    asset: string,
    found: ReadonlyMap<string, SceneBlock>,
  ): SceneBlock | null | undefined {
    if (found.has(block.id)) return null;
    if (showsPicture(block)) {
      if (block.image.asset !== asset) return undefined;
      const look = this.look(block.image);
      return look === block.picture ? null : { ...block, picture: look };
    }
    if (!coversOf(block).some((image) => image.asset === asset)) return undefined;
    const covers = this.#coversFor(block);
    return covers === block.covers || covers === undefined ? null : { ...block, covers };
  }

  /**
   * Notes that block `id` shows picture `asset`.
   */
  #note(asset: string, id: string): void {
    const ids = this.#showing.get(asset);
    if (ids === undefined) this.#showing.set(asset, new Set([id]));
    else ids.add(id);
  }

  /**
   * The images among `blocks` whose picture's look is no longer the one they carry, each with its
   * look now.
   */
  repictured(blocks: readonly SceneBlock[]): SceneBlock[] {
    return blocks.flatMap((block): SceneBlock[] => {
      if (!showsPicture(block)) {
        const covers = block.table === undefined ? undefined : this.#coversFor(block);
        return covers === undefined || covers === block.covers ? [] : [{ ...block, covers }];
      }
      const look = this.look(block.image);
      return look === block.picture ? [] : [{ ...block, picture: look }];
    });
  }

  /**
   * Lets every picture's address and copy go and stops reading; the board is closed.
   */
  close(): void {
    this.#closed = true;
    this.#queue.length = 0;
    this.#showing.clear();
    this.#covers.clear();
    for (const retry of this.#retries.values()) retry.cancel();
    this.#retries.clear();
    for (const decoded of this.#decoded.values()) this.#options.release(decoded);
    this.#decoded.clear();
  }

  /**
   * Starts reading the next pictures waiting, while fewer than PICTURE_READS are being read.
   */
  #readNext(): void {
    while (!this.#closed && this.#reading < PICTURE_READS) {
      const image = this.#queue.shift();
      if (image === undefined) return;
      this.#reading += 1;
      void this.#read(image).finally(() => {
        this.#reading -= 1;
        this.#readNext();
      });
    }
  }

  /**
   * Reads and decodes one picture and sets its look: ready, missing (asked for again later) or
   * failed.
   */
  async #read(image: ImageAsset): Promise<void> {
    let bytes: Uint8Array;
    try {
      bytes = await this.#options.load(image);
    } catch (error) {
      // The bytes are not here yet (a picture still syncing: not found, or refused by the core),
      // or the core answered what does not read: it is asked for again later.
      ignoreExpected(error, BridgeError, FormatError, NotFoundError);
      if (!this.#closed) this.#missing(image);
      return;
    }
    await this.#decode(image, bytes);
  }

  /**
   * Decodes one picture's bytes and sets its look: ready, or failed for bytes the webview cannot
   * show.
   */
  async #decode(image: ImageAsset, bytes: Uint8Array): Promise<void> {
    try {
      const decoded = await this.#options.decode(bytes, image);
      // A board closed while the picture decoded keeps nothing.
      if (this.#closed) return this.#options.release(decoded);
      this.#decoded.set(image.asset, decoded);
      this.#set(image.asset, { state: "ready", ...decoded });
    } catch (error) {
      // Bytes that are not the picture their name says (a FormatError), or that the webview
      // cannot decode (a DOMException), show the failed look.
      ignoreExpected(error, FormatError, DOMException);
      if (!this.#closed) this.#set(image.asset, { ...LOADING_PICTURE, state: "failed" });
    }
  }

  /**
   * Marks a picture the vault does not hold as missing and asks for it again later, each wait
   * twice the last, MISSING_RETRIES times.
   */
  #missing(image: ImageAsset): void {
    this.#set(image.asset, { ...LOADING_PICTURE, state: "missing" });
    const tries = this.#retries.get(image.asset)?.tries ?? 0;
    if (tries >= MISSING_RETRIES) return;
    const cancel = this.#later(() => {
      if (this.#closed) return;
      this.#queue.push(image);
      this.#readNext();
    }, MISSING_RETRY_MS * 2 ** tries);
    this.#retries.set(image.asset, { tries: tries + 1, cancel });
  }

  /**
   * Sets a picture's look, frozen, and tells the board.
   */
  #set(asset: string, look: ScenePicture): void {
    this.#looks.set(asset, Object.freeze(look));
    this.#options.changed(asset);
  }
}

/**
 * Whether two sets of covers show the same look for each picture.
 */
function sameLooks(one: TableCovers, other: TableCovers): boolean {
  if (one.size !== other.size) return false;
  for (const [asset, look] of one) if (other.get(asset) !== look) return false;
  return true;
}

/**
 * Runs `run` once the current task is over, answering how to cancel it.
 */
export type RefreshTimer = (run: () => void) => () => void;

/**
 * What the refresh needs of the board's scene: one block as it is now, and to draw blocks again.
 */
export interface PictureScene {
  block(id: string): SceneBlock | undefined;
  refreshBlocks(blocks: readonly SceneBlock[]): void;
}

/**
 * A timer from `setTimeout`, which runs in a hidden window too (a frame would not).
 */
const SOON: RefreshTimer = (run) => {
  const timer = setTimeout(run, 0);
  return () => clearTimeout(timer);
};

/**
 * What finds the blocks whose picture changed: the pictures of images, or the drawings of
 * Mermaid diagrams by their source (#1263).
 */
export interface Repicturing {
  repicturedFor(
    keys: Iterable<string>,
    blockOf: (id: string) => SceneBlock | undefined,
  ): SceneBlock[];
}

/**
 * Draws the images of the pictures that loaded again (#1108): the pictures noted in one task
 * become one `refreshBlocks` with only the images showing them, never a copy and scan of the
 * board's blocks for each picture. A diagram's drawings are refreshed the same way, by source.
 */
export class PictureRefresh {
  readonly #pictures: Repicturing;
  readonly #scene: () => PictureScene | null;
  readonly #soon: RefreshTimer;
  readonly #assets = new Set<string>();
  #cancel: (() => void) | null = null;

  constructor(pictures: Repicturing, scene: () => PictureScene | null, soon = SOON) {
    this.#pictures = pictures;
    this.#scene = scene;
    this.#soon = soon;
  }

  /**
   * Notes that picture `asset` changed; the images are drawn again once, after the task.
   */
  note(asset: string): void {
    this.#assets.add(asset);
    this.#cancel ??= this.#soon(() => this.flush());
  }

  /**
   * Draws the images of the pictures noted so far again, now.
   */
  flush(): void {
    this.#cancel = null;
    const assets = [...this.#assets];
    this.#assets.clear();
    const scene = this.#scene();
    if (scene === null || assets.length === 0) return;
    const changed = this.#pictures.repicturedFor(assets, (id) => scene.block(id));
    if (changed.length > 0) scene.refreshBlocks(changed);
  }

  /**
   * Forgets the pictures noted and draws nothing; the board is closed.
   */
  close(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#assets.clear();
  }
}
