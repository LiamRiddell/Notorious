/**
 * @module
 * Brings the CJK faces in as text needs them (#125, ADR-0261). A CJK face is megabytes, so the
 * page does not carry it: the core hands over one slice of it (a few tens of kilobytes, holding
 * the characters of one `unicode-range`) through a bound function the first time a text uses a
 * character in it. The loader checks what it is handed against a chain that starts at the page's
 * own head: the manifest must hash to what the head names, and each slice to what the manifest
 * names; a file that does not is refused and the system's face draws the text instead.
 *
 * A slice becomes a `FontFace` registered in the page's font set, and when a batch of slices has
 * arrived the fonts are said to have changed once, which fits and draws the text again in the
 * new face; CJK characters are one em wide in the fallback and in Noto alike, so the text does not
 * move more than the one redraw.
 *
 * The loader keeps the name ADR-0261 gave it and loads every face the manifest lists a slice at a
 * time (ADR-0415): the canvas faces, Noto Sans and Noto Sans Mono, whose Latin, Cyrillic and Greek
 * are asked for as the page starts (`preload`), and the Noto Sans face of each script they do not
 * hold, asked for the first time text holds a character of it. Until a slice arrives, its
 * characters are drawn in the next face of the stack, and the text is fitted once more when it
 * does.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Canvas as Canvas measures text
 *   participant Loader as CjkFontLoader
 *   participant Core as Core (bound function)
 *   participant Fonts as document.fonts
 *   Canvas->>Loader: want("你好" or "مرحبا")
 *   Loader->>Core: "manifest" (once)
 *   Core-->>Loader: manifest text, hashed against the head
 *   Loader->>Core: "sc-012" or "arabic-000"
 *   Core-->>Loader: base64 bytes, hashed against the manifest
 *   Loader->>Fonts: add FontFace (unicode-range of the slice)
 *   Loader-->>Canvas: the fonts changed, once per batch
 * ```
 */
import {
  CANVAS_MONO_FAMILY,
  CANVAS_MONO_SCRIPT,
  CANVAS_SCRIPT,
  familiesOf,
  FONT_MANIFEST_REQUEST,
  type FontManifest,
  indexSlices,
  isCjkCodePoint,
  isCjkScript,
  isFontSliceId,
  isSlicedScript,
  MAX_FONT_MANIFEST_LENGTH,
  MAX_FONT_SLICE_BASE64,
  MAX_FONT_SLICE_BYTES,
  readFontManifest,
  scriptFaceText,
  scriptForLanguage,
  scriptForText,
  sliceFamily,
  type SliceIndex,
  sliceScriptOf,
} from "@notorious/protocol";
import { base64ToBytes } from "./base64.ts";
import {
  FormatError,
  ignoreExpected,
  InvalidOperationError,
  IOError,
  NotFoundError,
  NotSupportedError,
} from "@notorious/validation/errors";

/**
 * The failures a font load expects, each leaving the text in the system's face: a file or
 * manifest that does not read or match (FormatError), one refused a moment ago
 * (InvalidOperationError), one the page or the manifest does not name (NotFoundError), an app
 * that offers no fonts (NotSupportedError), the core not handing it over (IOError), and a face
 * the page's font set refuses (DOMException).
 */
export const FONT_REFUSALS = [
  FormatError,
  InvalidOperationError,
  NotFoundError,
  NotSupportedError,
  IOError,
  DOMException,
] as const;

/**
 * How many slices are asked for at once.
 */
export const CONCURRENT_SLICES = 4;

/**
 * How long a refused or failed file is left alone before it is asked for again, in milliseconds.
 */
export const RETRY_AFTER_MS = 60_000;

/**
 * The longest text the loader keeps waiting for a load that is under way, in characters.
 */
const MAX_PENDING_TEXT = 20_000;

/**
 * The most characters of one text the loader reads for the slices it needs: a text measured or
 * drawn comes a few characters at a time, and an export's is read to this bound.
 */
const MAX_WANTED_TEXT = 4_000;

/**
 * The most slices `preload` keeps asked for at once.
 */
const MAX_PRELOADED = 64;

/**
 * The first code point the canvas face's first load does not hold: below it, a character needs
 * no slice beyond the first load.
 */
const FIRST_EXTENDED_CODE = 0x0100;

/**
 * Everything the loader needs of the page, so a test gives its own.
 */
export interface CjkFontPort {
  /**
   * Asks the core (the bound function) for the manifest or a slice. Anything may come back.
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
   * Registers a slice's face in the page's font set under `family`, for the characters in
   * `range`. Resolves once it is loaded; rejects when the browser refuses the file.
   */
  addFace(family: string, bytes: Uint8Array, range: string): Promise<void>;
  /**
   * The person's language, as a tag such as `ja-JP`.
   */
  language(): unknown;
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
 * Text wanted in one script: the script's id and its characters.
 */
interface Wanted {
  readonly script: string;
  readonly text: string;
}

/**
 * A script's slices, as the loader holds them.
 */
interface ScriptSlices {
  readonly index: SliceIndex;
  readonly byId: ReadonlyMap<string, { readonly bytes: number; readonly sha256: string }>;
}

/**
 * Loads the faces a text needs, a slice at a time, once each.
 */
export class CjkFontLoader {
  readonly #port: CjkFontPort;
  readonly #loaded = new Set<string>();
  readonly #failed = new Map<string, number>();
  readonly #scripts = new Map<string, ScriptSlices>();
  #manifest: Promise<FontManifest> | null = null;
  #manifestFailedAt: number | null = null;
  #pending: Wanted[] = [];
  #preloaded = new Set<string>();
  #pendingLength = 0;
  #running: Promise<void> | null = null;

  constructor(port: CjkFontPort) {
    this.#port = port;
  }

  /**
   * The ids of the slices loaded so far.
   */
  loaded(): ReadonlySet<string> {
    return this.#loaded;
  }

  /**
   * Notes that `text` is wanted in the CSS font family list `family`, and starts loading the
   * slices holding its characters: a CJK script's for its CJK characters, a script face's for its
   * script's, the canvas face's for Latin, Greek and Cyrillic past the first load, and the canvas
   * mono face's too where the list names it. `idle` answers once the loads have finished. Text in
   * Latin-1 alone costs one pass over its characters.
   */
  want(text: string, family = ""): void {
    const wanted = this.#wantedIn(text, family);
    const length = wanted.reduce((sum, entry) => sum + entry.text.length, 0);
    if (wanted.length === 0 || this.#pendingLength + length > MAX_PENDING_TEXT) return;
    this.#pending.push(...wanted);
    this.#pendingLength += length;
    this.#start();
  }

  /**
   * Starts loading slices by id before any text asks for them: the first load's (ADR-0415). An
   * id of the wrong shape, or one the manifest does not list, is passed over. `idle` answers once
   * the loads have finished.
   */
  preload(ids: readonly string[]): void {
    for (const id of ids.slice(0, MAX_PRELOADED)) {
      if (isFontSliceId(id) && this.#preloaded.size < MAX_PRELOADED) this.#preloaded.add(id);
    }
    this.#start();
  }

  /**
   * Resolves once every load asked for so far has finished, whether or not it succeeded.
   */
  async idle(): Promise<void> {
    while (this.#running !== null) await this.#running;
  }

  /**
   * The text of each script `text` needs a slice of, drawn in the CSS font family list `family`.
   */
  #wantedIn(text: string, family: string): Wanted[] {
    let cjk = "";
    let extended = "";
    for (const character of text.slice(0, MAX_WANTED_TEXT)) {
      const code = character.codePointAt(0) ?? 0;
      if (isCjkCodePoint(code)) cjk += character;
      else if (code >= FIRST_EXTENDED_CODE) extended += character;
    }
    const wanted: Wanted[] = [];
    if (cjk !== "") {
      const script = scriptForText(cjk, scriptForLanguage(this.#port.language()));
      wanted.push({ script, text: cjk });
    }
    if (extended === "") return wanted;
    // Every stack falls to the canvas face; only a mono stack names the canvas mono face.
    wanted.push({ script: CANVAS_SCRIPT, text: extended });
    if (familiesOf(family).includes(CANVAS_MONO_FAMILY)) {
      wanted.push({ script: CANVAS_MONO_SCRIPT, text: extended });
    }
    for (const [script, characters] of scriptFaceText(extended)) {
      wanted.push({ script, text: characters });
    }
    return wanted;
  }

  /**
   * Starts the run that loads what is waiting, unless one is under way.
   */
  #start(): void {
    this.#running ??= this.#run().finally(() => {
      this.#running = null;
    });
  }

  async #run(): Promise<void> {
    // The first line gives want() time to queue the rest of a burst of measures.
    await Promise.resolve();
    while (this.#pending.length > 0 || this.#preloaded.size > 0) {
      const batch = this.#pending;
      const preloaded = [...this.#preloaded];
      this.#pending = [];
      this.#preloaded = new Set();
      this.#pendingLength = 0;
      try {
        await this.#readManifest();
      } catch (error) {
        // The system's face draws the text; the manifest is asked for again after a while.
        ignoreExpected(error, ...FONT_REFUSALS);
        continue;
      }
      const ids = this.#idsFor(batch, preloaded);
      const added = await this.#loadAll(ids);
      if (added > 0) this.#port.changed();
    }
  }

  /**
   * The manifest, asked for once; a refused one is asked for again after `RETRY_AFTER_MS`.
   */
  #readManifest(): Promise<FontManifest> {
    const failedAt = this.#manifestFailedAt;
    if (failedAt !== null && this.#port.now() - failedAt < RETRY_AFTER_MS) {
      return Promise.reject(
        new InvalidOperationError({
          message: "the font manifest was refused a moment ago",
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

  async #fetchManifest(): Promise<FontManifest> {
    const expected = this.#port.expectedManifestHash();
    if (expected === undefined) {
      throw new NotFoundError({ message: "the page names no font manifest", part: "page" });
    }
    const text = await this.#port.request(FONT_MANIFEST_REQUEST);
    if (typeof text !== "string" || text.length === 0 || text.length > MAX_FONT_MANIFEST_LENGTH) {
      throw new FormatError({ message: "the core sent no usable font manifest", part: "page" });
    }
    if (await this.#port.sha256(new TextEncoder().encode(text)) !== expected) {
      throw new FormatError({
        message: "the font manifest does not match the hash the page names; it was refused",
        part: "page",
      });
    }
    const read = readFontManifest(text);
    if (!read.ok) throw new FormatError({ message: read.reason, part: "page" });
    for (const script of read.manifest.scripts) {
      if (isSlicedScript(script.id)) {
        this.#scripts.set(script.id, scriptSlices(script.slices, isCjkScript(script.id)));
      }
    }
    return read.manifest;
  }

  /**
   * The slices the batch and the preloaded ids need that are neither loaded nor recently refused,
   * each once, the preloaded first.
   */
  #idsFor(batch: readonly Wanted[], preloaded: readonly string[]): string[] {
    const candidates = [...preloaded];
    for (const { script, text } of batch) {
      candidates.push(...(this.#scripts.get(script)?.index.slicesFor(text) ?? []));
    }
    const wanted = new Set<string>();
    const now = this.#port.now();
    for (const id of candidates) {
      const failedAt = this.#failed.get(id);
      if (this.#loaded.has(id) || (failedAt !== undefined && now - failedAt < RETRY_AFTER_MS)) {
        continue;
      }
      wanted.add(id);
    }
    return [...wanted];
  }

  /**
   * Loads `ids` a few at a time; answers how many arrived. A slice that fails is remembered and
   * leaves the others alone.
   */
  async #loadAll(ids: readonly string[]): Promise<number> {
    let added = 0;
    const queue = [...ids];
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        try {
          await this.#loadSlice(id);
          this.#loaded.add(id);
          added++;
        } catch (error) {
          // A slice refused or out of reach is remembered and asked for again after a while.
          ignoreExpected(error, ...FONT_REFUSALS);
          this.#failed.set(id, this.#port.now());
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENT_SLICES, queue.length) }, worker));
    return added;
  }

  /**
   * Asks for one slice, checks it against the manifest and registers its face under its script's
   * family.
   */
  async #loadSlice(id: string): Promise<void> {
    const script = sliceScriptOf(id);
    const slices = script === undefined ? undefined : this.#scripts.get(script);
    const listed = slices?.byId.get(id);
    const range = slices?.index.rangeOf(id);
    const family = sliceFamily(script);
    if (listed === undefined || range === undefined || family === undefined) {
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
    await this.#port.addFace(family, bytes, range);
  }
}

/**
 * A script's slices indexed for lookups by character and by id. A CJK script's index is asked for
 * its CJK characters only; any other script's for every character its slices list.
 */
function scriptSlices(
  slices: readonly {
    readonly id: string;
    readonly range: string;
    readonly bytes: number;
    readonly sha256: string;
  }[],
  cjk: boolean,
): ScriptSlices {
  return {
    index: cjk ? indexSlices(slices) : indexSlices(slices, () => true),
    byId: new Map(slices.map((slice) => [slice.id, { bytes: slice.bytes, sha256: slice.sha256 }])),
  };
}
