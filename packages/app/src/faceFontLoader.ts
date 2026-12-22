/**
 * @module
 * Brings the block faces in as text needs them (#125, ADR-0263). The Latin and Cyrillic faces of
 * the closed font list are not in the page: the core hands over one file (a few tens of kilobytes,
 * one script of one typeface) through the bound function that also hands over the CJK slices, the
 * first time the canvas wants a typeface or a text in a script. The loader checks what it is handed
 * against the chain the CJK slices use: the manifest must hash to what the page's head names, and
 * each file to what the manifest names; a file that does not is refused and the system's face
 * draws the text instead.
 *
 * A file becomes a `FontFace` registered in the page's font set before the canvas is told, and a
 * batch of files ends in one `changed()`, which fits and draws the text again in the new face. The
 * text a face does not cover in a file it has not loaded yet falls back for one frame; that is the
 * single redraw ADR-0252 already had.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Canvas as Canvas wants "Inter", "Привет"
 *   participant Loader as FaceFontLoader
 *   participant Core as Core (bound function)
 *   participant Fonts as document.fonts
 *   Canvas->>Loader: want(family list, text)
 *   Loader->>Core: "faces" (once)
 *   Core-->>Loader: manifest text, hashed against the head
 *   Loader->>Core: "inter-cyrillic"
 *   Core-->>Loader: base64 bytes, hashed against the manifest
 *   Loader->>Fonts: add FontFace (family, weight, unicode-range)
 *   Loader-->>Canvas: the fonts changed, once per batch
 * ```
 */
import {
  FACES_MANIFEST_REQUEST,
  facesFor,
  type FacesManifest,
  MAX_FACES_MANIFEST_LENGTH,
  MAX_FONT_SLICE_BASE64,
  MAX_FONT_SLICE_BYTES,
  readFacesManifest,
} from "@notorious/protocol";
import { base64ToBytes } from "./base64.ts";
import { FONT_REFUSALS } from "./cjkFontLoader.ts";
import {
  FormatError,
  ignoreExpected,
  InvalidOperationError,
  NotFoundError,
} from "@notorious/validation/errors";

/**
 * How many files are asked for at once.
 */
export const CONCURRENT_FACES = 4;

/**
 * How long a refused or failed file is left alone before it is asked for again, in milliseconds.
 */
export const FACE_RETRY_AFTER_MS = 60_000;

/**
 * The most typefaces the loader keeps text waiting for, and the most characters of text per
 * typeface: a hostile or huge ask costs a bounded amount.
 */
const MAX_PENDING_FAMILIES = 100;
const MAX_PENDING_TEXT = 4_000;

/**
 * Everything the loader needs of the page, so a test gives its own.
 */
export interface FaceFontPort {
  /**
   * Asks the core (the bound function) for the manifest or a face file. Anything may come back.
   */
  request(what: string): Promise<unknown>;
  /**
   * The base64 SHA-256 of the manifest the page's head names, or undefined when it names none.
   */
  expectedManifestHash(): string | undefined;
  /**
   * The base64 SHA-256 of some bytes.
   */
  sha256(bytes: Uint8Array): Promise<string>;
  /**
   * Registers a face in the page's font set under `family`, at `weight` (a weight or a range of
   * them), for the characters in `range`. Resolves once it is loaded; rejects when the browser
   * refuses the file.
   */
  addFace(family: string, bytes: Uint8Array, range: string, weight: string): Promise<void>;
  /**
   * Says the page's fonts changed, so text is fitted and drawn again.
   */
  changed(): void;
  /**
   * The time, in milliseconds.
   */
  now(): number;
}

/**
 * Loads the block faces a typeface and a text need, once each.
 */
export class FaceFontLoader {
  readonly #port: FaceFontPort;
  readonly #loaded = new Set<string>();
  readonly #failed = new Map<string, number>();
  readonly #inflight = new Map<string, Promise<boolean>>();
  #manifest: Promise<FacesManifest> | null = null;
  #manifestFailedAt: number | null = null;
  #pending = new Map<string, string>();
  #running: Promise<void> | null = null;

  constructor(port: FaceFontPort) {
    this.#port = port;
  }

  /**
   * The ids of the files loaded so far.
   */
  loaded(): ReadonlySet<string> {
    return this.#loaded;
  }

  /**
   * Notes that `text` is wanted in `family` (a CSS font family list; empty text means the
   * typeface's everyday Latin) and starts loading the files holding it. Answers once everything
   * asked for so far has finished, whether or not it succeeded. Anything that is not text is
   * read as nothing.
   */
  want(family: unknown, text: unknown): Promise<void> {
    if (typeof family === "string" && family !== "") {
      const known = this.#pending.get(family);
      if (known !== undefined || this.#pending.size < MAX_PENDING_FAMILIES) {
        // Empty text is the typeface's everyday Latin, which a space stands for when texts join.
        const added = typeof text === "string" && text !== "" ? text : " ";
        this.#pending.set(family, (known ?? "").concat(added).slice(0, MAX_PENDING_TEXT));
      }
      this.#running ??= this.#run().finally(() => {
        this.#running = null;
      });
    }
    return this.idle();
  }

  /**
   * Resolves once every load asked for so far has finished.
   */
  async idle(): Promise<void> {
    while (this.#running !== null) await this.#running;
  }

  async #run(): Promise<void> {
    // The first line gives want() time to queue the rest of a burst of asks.
    await Promise.resolve();
    while (this.#pending.size > 0) {
      const batch = this.#pending;
      this.#pending = new Map();
      let manifest: FacesManifest;
      try {
        manifest = await this.#readManifest();
      } catch (error) {
        // The system's face draws the text; the manifest is asked for again after a while.
        ignoreExpected(error, ...FONT_REFUSALS);
        continue;
      }
      const added = await this.#loadAll(this.#idsFor(manifest, batch));
      if (added > 0) this.#port.changed();
    }
  }

  /**
   * The manifest, asked for once; a refused one is asked for again after `FACE_RETRY_AFTER_MS`.
   */
  #readManifest(): Promise<FacesManifest> {
    const failedAt = this.#manifestFailedAt;
    if (failedAt !== null && this.#port.now() - failedAt < FACE_RETRY_AFTER_MS) {
      return Promise.reject(
        new InvalidOperationError({
          message: "the faces manifest was refused a moment ago",
          part: "page",
        }),
      );
    }
    this.#manifest ??= this.#fetchManifest().catch((thrown: unknown) => {
      this.#manifest = null;
      this.#manifestFailedAt = this.#port.now();
      throw thrown;
    });
    return this.#manifest;
  }

  async #fetchManifest(): Promise<FacesManifest> {
    const expected = this.#port.expectedManifestHash();
    if (expected === undefined) {
      throw new NotFoundError({ message: "the page names no faces manifest", part: "page" });
    }
    const text = await this.#port.request(FACES_MANIFEST_REQUEST);
    if (typeof text !== "string" || text.length === 0 || text.length > MAX_FACES_MANIFEST_LENGTH) {
      throw new FormatError({ message: "the core sent no usable faces manifest", part: "page" });
    }
    if (await this.#port.sha256(new TextEncoder().encode(text)) !== expected) {
      throw new FormatError({
        message: "the faces manifest does not match the hash the page names; it was refused",
        part: "page",
      });
    }
    const read = readFacesManifest(text);
    if (!read.ok) throw new FormatError({ message: read.reason, part: "page" });
    return read.manifest;
  }

  /**
   * The files the batch needs that are neither loaded nor recently refused, each once.
   */
  #idsFor(manifest: FacesManifest, batch: ReadonlyMap<string, string>): string[] {
    const wanted = new Set<string>();
    const now = this.#port.now();
    for (const [family, text] of batch) {
      for (const id of facesFor(manifest, family, text)) {
        const failedAt = this.#failed.get(id);
        if (
          this.#loaded.has(id) || (failedAt !== undefined && now - failedAt < FACE_RETRY_AFTER_MS)
        ) {
          continue;
        }
        wanted.add(id);
      }
    }
    return [...wanted];
  }

  /**
   * Loads `ids` a few at a time; answers how many arrived. A file that fails is remembered and
   * leaves the others alone.
   */
  async #loadAll(ids: readonly string[]): Promise<number> {
    let added = 0;
    const queue = [...ids];
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        if (await this.#loadOne(id)) added++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENT_FACES, queue.length) }, worker));
    return added;
  }

  /**
   * Loads one file unless it is already on its way; answers true when this call brought it in.
   */
  async #loadOne(id: string): Promise<boolean> {
    const running = this.#inflight.get(id);
    if (running !== undefined) return await running.then(() => false);
    const load = this.#loadFile(id).then(
      () => {
        this.#loaded.add(id);
        return true;
      },
      (error: unknown) => {
        // A file refused or out of reach is remembered and asked for again after a while.
        ignoreExpected(error, ...FONT_REFUSALS);
        this.#failed.set(id, this.#port.now());
        return false;
      },
    ).finally(() => {
      this.#inflight.delete(id);
    });
    this.#inflight.set(id, load);
    return await load;
  }

  /**
   * Asks for one file, checks it against the manifest and registers its face.
   */
  async #loadFile(id: string): Promise<void> {
    const manifest = await this.#readManifest();
    const listed = manifest.faces.find((face) => face.id === id);
    if (listed === undefined) {
      throw new NotFoundError({ message: "not a font the manifest lists", part: "page" });
    }
    // The file the core hands over is checked for its length, then its size, then its hash.
    const answer = await this.#port.request(id);
    if (
      typeof answer !== "string" || answer.length === 0 || answer.length > MAX_FONT_SLICE_BASE64
    ) {
      throw new FormatError({ message: "the core sent no usable font file", part: "page" });
    }
    // Base64 that does not read, or bytes of another size, are not the file the manifest lists.
    const bytes = base64ToBytes(answer);
    if (bytes === null || bytes.length > MAX_FONT_SLICE_BYTES || bytes.length !== listed.bytes) {
      throw new FormatError({
        message: "the font file is not the size the manifest lists",
        part: "page",
      });
    }
    if (await this.#port.sha256(bytes) !== listed.sha256) {
      throw new FormatError({
        message: "the font file does not match the manifest; it was refused",
        part: "page",
      });
    }
    await this.#port.addFace(listed.family, bytes, listed.range, listed.weight);
  }
}
