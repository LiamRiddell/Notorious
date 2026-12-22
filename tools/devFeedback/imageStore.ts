/**
 * @module
 * Where a thread's pictures are kept (ADR-0621): `images/<item id>/<picture id>.<type>` for the
 * bytes and `images/<item id>/<picture id>.json` for what they are. Both are written once and never
 * changed, the bytes first, so a description always has its picture. Every path is built from an id
 * that passed its pattern, which has no separator or dot, so nothing leaves the store. A sender's
 * claimed type is ignored: the bytes must be a PNG, a JPEG or a WebP, read from their own header.
 */
import { dirname, join } from "@std/path";
import { check, checkJson } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  ArgumentError,
  type ErrorPart,
  LimitExceededError,
  NotFoundError,
} from "@notorious/validation/errors";
import { jsonNames, publishNew, TEMPORARY_PREFIX } from "./files.ts";
import {
  extensionOf,
  FEEDBACK_IMAGE_LIMITS,
  FEEDBACK_IMAGE_ROLES,
  type FeedbackImage,
  feedbackImageId,
  type FeedbackImageRole,
  feedbackImageSchema,
  readImageHeader,
} from "./images.ts";
import { FEEDBACK_ID_PATTERN } from "./schema.ts";

const LOG_PART: ErrorPart = "process";

/**
 * What the sender says about a picture.
 */
export interface ImageDetails {
  readonly role: FeedbackImageRole;
  readonly alt: string;
  readonly by: string;
}

/**
 * Writes `bytes` to `path` only when nothing is there, in one atomic step.
 */
async function publishNewBytes(path: string, bytes: Uint8Array): Promise<void> {
  const temporary = join(dirname(path), `${TEMPORARY_PREFIX}${crypto.randomUUID()}`);
  await Deno.writeFile(temporary, bytes);
  try {
    await Deno.link(temporary, path);
  } finally {
    await Deno.remove(temporary).catch((left) => {
      if (!(left instanceof Deno.errors.NotFound)) throw left;
    });
  }
}

/**
 * The folder of the pictures of item `itemId`, which must be an item id.
 */
function folderOf(root: string, itemId: string): string {
  if (!FEEDBACK_ID_PATTERN.test(itemId)) {
    throw new ArgumentError({ message: "the id is not an item id" });
  }
  return join(root, "images", itemId);
}

/**
 * The pictures of a store in `root`.
 */
export class ImageStore {
  readonly #root: string;
  readonly #now: () => Date;

  constructor(root: string, now: () => Date = () => new Date()) {
    this.#root = root;
    this.#now = now;
  }

  /**
   * Keeps a picture for item `itemId`: its bytes are read for their type and size, refused when they
   * are not a picture or are over the limits, and the answer describes what was kept. The caller has
   * checked that the item exists.
   */
  async add(itemId: string, bytes: Uint8Array, details: ImageDetails): Promise<FeedbackImage> {
    const folder = folderOf(this.#root, itemId);
    if (bytes.byteLength === 0) throw new ArgumentError({ message: "the picture is empty" });
    if (bytes.byteLength > FEEDBACK_IMAGE_LIMITS.bytes) {
      throw new LimitExceededError({ message: "the picture is larger than the limit" });
    }
    const header = readImageHeader(bytes);
    if (header === null) {
      throw new ArgumentError({ message: "the file is not a PNG, a JPEG or a WebP picture" });
    }
    if (!FEEDBACK_IMAGE_ROLES.includes(details.role)) {
      throw new ArgumentError({ message: "the role of a picture is not known" });
    }
    if ((await this.list(itemId)).length >= FEEDBACK_IMAGE_LIMITS.perItem) {
      throw new LimitExceededError({ message: "the item holds as many pictures as it may" });
    }
    const at = this.#now();
    const random = [...crypto.getRandomValues(new Uint8Array(3))]
      .map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const id = `img-${at.getTime().toString(36).padStart(8, "0")}-${random}`;
    const described = check(feedbackImageSchema, {
      id,
      role: details.role,
      alt: details.alt,
      mime: header.mime,
      bytes: bytes.byteLength,
      width: header.width,
      height: header.height,
      by: details.by,
      at: at.toISOString(),
    }, "picture");
    if (!described.ok) {
      throw new ArgumentError({
        message: `${described.problem.path}: ${described.problem.message}`,
      });
    }
    await Deno.mkdir(folder, { recursive: true });
    // The bytes land first, so a description is never seen without its picture.
    await publishNewBytes(join(folder, `${id}.${extensionOf(header.mime)}`), bytes);
    await publishNew(join(folder, `${id}.json`), JSON.stringify(described.value));
    return described.value;
  }

  /**
   * The pictures of item `itemId`, oldest first. A description that cannot be read, or whose bytes
   * are missing, is logged and left out.
   */
  async list(itemId: string): Promise<FeedbackImage[]> {
    const folder = folderOf(this.#root, itemId);
    const images: FeedbackImage[] = [];
    for (const name of await jsonNames(folder)) {
      try {
        const read = checkJson(
          feedbackImageSchema,
          await Deno.readTextFile(join(folder, name)),
          name,
        );
        const known = read.ok && `${read.value.id}.json` === name;
        if (read.ok && known && (await this.#hasBytes(folder, read.value))) images.push(read.value);
        else if (!read.ok || !known) {
          loggedFallback(
            new ArgumentError({ message: "a picture file is not a picture" }),
            null,
            LOG_PART,
          );
        }
      } catch (error) {
        loggedFallback(error, null, LOG_PART, Deno.errors.NotFound);
      }
    }
    return images;
  }

  /**
   * The bytes and description of picture `imageId` of item `itemId`.
   */
  async read(
    itemId: string,
    imageId: string,
  ): Promise<{ readonly image: FeedbackImage; readonly bytes: Uint8Array }> {
    const folder = folderOf(this.#root, itemId);
    const id = check(feedbackImageId, imageId, "picture");
    if (!id.ok) throw new ArgumentError({ message: "the id is not a picture id" });
    const found = (await this.list(itemId)).find((image) => image.id === id.value);
    if (found === undefined) throw new NotFoundError({ message: "no picture has this id" });
    const path = join(folder, `${found.id}.${extensionOf(found.mime)}`);
    return { image: found, bytes: await Deno.readFile(path) };
  }

  async #hasBytes(folder: string, image: FeedbackImage): Promise<boolean> {
    try {
      const found = await Deno.stat(join(folder, `${image.id}.${extensionOf(image.mime)}`));
      return found.isFile && found.size === image.bytes;
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      return false;
    }
  }
}
