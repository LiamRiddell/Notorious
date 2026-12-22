/**
 * @module
 * The core's end of the fonts the page is handed (#125): the bound function `notoriousFont`
 * answers a manifest's text and, for an id the manifest lists, that file as base64. Two sets of
 * files are served this way: the CJK slices (ADR-0261, `packages/ui/fonts/cjk/`) and the Latin
 * and Cyrillic block faces (ADR-0263, `packages/ui/fonts/`). It reads only those folders the
 * build carries, by a path made from a validated id, so nothing else on disk can be asked for; it
 * needs no permission the app does not already hold. It hashes each file against the manifest
 * before handing it over, so a file changed on disk is refused here, and the page checks the same
 * hash again against the manifest whose own hash its head names.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Bound as notoriousFont (main thread)
 *   participant Disk as fonts folders
 *   Page->>Bound: "faces" or "manifest"
 *   Bound-->>Page: the manifest's text
 *   Page->>Bound: "inter-cyrillic" or "jp-012"
 *   Bound->>Disk: inter-cyrillic.woff2 or jp/012.woff2
 *   Bound->>Bound: size and SHA-256 against the manifest
 *   Bound-->>Page: base64 bytes, or a refusal
 * ```
 */
import { encodeBase64 } from "@std/encoding";
import {
  faceFile,
  FACES_MANIFEST_REQUEST,
  type FacesManifest,
  FONT_MANIFEST_REQUEST,
  type FontManifest,
  fontSliceFile,
  isFaceId,
  isFontSliceId,
  readFacesManifest,
  readFontManifest,
} from "@notorious/protocol";
import { ArgumentError, FormatError, IOError, NotFoundError } from "@notorious/validation/errors";

/**
 * Where the build carries the CJK slices and their manifest.
 */
export const FONT_FILES_URL: URL = new URL("../../../packages/ui/fonts/cjk/", import.meta.url);

/**
 * Where the build carries the block faces (Latin and Cyrillic, ADR-0263) and their manifest.
 */
export const FACE_FILES_URL: URL = new URL("../../../packages/ui/fonts/", import.meta.url);

/**
 * Reads a manifest's text, or undefined where the build carries none.
 */
async function readManifestFile(url: URL): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(url);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

/**
 * Reads the manifest text the build carries, or undefined where it carries none (a build made
 * without the CJK faces draws CJK text in the system's face).
 */
export function readFontManifestText(folder: URL = FONT_FILES_URL): Promise<string | undefined> {
  return readManifestFile(new URL("manifest.json", folder));
}

/**
 * Reads the block faces' manifest text the build carries, or undefined where it carries none (a
 * build made without it draws those faces in the system's face).
 */
export function readFacesManifestText(folder: URL = FACE_FILES_URL): Promise<string | undefined> {
  return readManifestFile(new URL("faces.json", folder));
}

/**
 * The manifests the page names by hash, which the core answers requests against.
 */
export interface FontManifests {
  /**
   * The CJK slices' manifest text (ADR-0261).
   */
  readonly cjk?: string | null | undefined;
  /**
   * The block faces' manifest text (ADR-0263).
   */
  readonly faces?: string | null | undefined;
}

/**
 * The base64 SHA-256 of some bytes.
 */
async function sha256Base64(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  return encodeBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", copy)));
}

/**
 * Hands the page the font files. It holds the manifests it was last given parsed, so a request
 * does not parse a few hundred kilobytes again.
 */
export class FontFiles {
  readonly #folder: URL;
  readonly #faceFolder: URL;
  #text: string | null = null;
  #manifest: FontManifest | null = null;
  #faceText: string | null = null;
  #faceManifest: FacesManifest | null = null;

  constructor(folder: URL = FONT_FILES_URL, faceFolder: URL = FACE_FILES_URL) {
    this.#folder = folder;
    this.#faceFolder = faceFolder;
  }

  /**
   * Answers a request from the page, whichever of the files it is for: the faces manifest or a
   * block face (ADR-0263), or the CJK manifest or slice (ADR-0261). The id patterns do not
   * overlap, so a request names one kind of file or none.
   */
  handle(manifests: FontManifests, request: unknown): Promise<string> {
    if (request === FACES_MANIFEST_REQUEST || isFaceId(request)) {
      return this.answerFace(manifests.faces, request);
    }
    return this.answer(manifests.cjk, request);
  }

  /**
   * Answers a request from the page against `manifestText`, the CJK manifest the page's head
   * names: the text itself for `"manifest"`, a listed slice's bytes as base64 for its id.
   * Anything else, a slice the manifest does not list, a file that is missing or not the one
   * listed, is a refusal (a rejected promise whose Error says why).
   */
  async answer(manifestText: string | null | undefined, request: unknown): Promise<string> {
    if (manifestText === null || manifestText === undefined) {
      throw new NotFoundError({ message: "this build carries no CJK fonts", context: NO_FONTS });
    }
    if (request === FONT_MANIFEST_REQUEST) return manifestText;
    if (!isFontSliceId(request)) throw notCarried(true);
    const manifest = this.#read(manifestText);
    const slice = manifest.scripts.flatMap((script) => script.slices).find((listed) =>
      listed.id === request
    );
    if (slice === undefined) throw notCarried(false);
    return await this.#checked(
      new URL(fontSliceFile(request), this.#folder),
      slice.bytes,
      slice.sha256,
    );
  }

  /**
   * Answers a request against `manifestText`, the faces manifest the page's head names: the text
   * itself for `"faces"`, a listed face's bytes as base64 for its id. Anything else, a face the
   * manifest does not list, a file that is missing or not the one listed, is a refusal.
   */
  async answerFace(manifestText: string | null | undefined, request: unknown): Promise<string> {
    if (manifestText === null || manifestText === undefined) {
      throw new NotFoundError({ message: "this build carries no block faces", context: NO_FONTS });
    }
    if (request === FACES_MANIFEST_REQUEST) return manifestText;
    if (!isFaceId(request)) throw notCarried(true);
    const listed = this.#readFaces(manifestText).faces.find((face) => face.id === request);
    if (listed === undefined) throw notCarried(false);
    return await this.#checked(
      new URL(faceFile(request), this.#faceFolder),
      listed.bytes,
      listed.sha256,
    );
  }

  /**
   * A file's bytes as base64 once its size and SHA-256 are the manifest's, or a refusal.
   */
  async #checked(url: URL, bytes: number, sha256: string): Promise<string> {
    let content: Uint8Array;
    try {
      content = await Deno.readFile(url);
    } catch (error) {
      throw new IOError({ message: "the font file could not be read", cause: error });
    }
    if (content.length !== bytes || await sha256Base64(content) !== sha256) {
      throw new FormatError({
        message: "the font file is not the one the manifest lists; it was refused",
        context: { what: "font" },
      });
    }
    return encodeBase64(content);
  }

  /**
   * The parsed CJK manifest for `text`, read once while the text stays the same.
   */
  #read(text: string): FontManifest {
    if (this.#manifest !== null && this.#text === text) return this.#manifest;
    const read = readFontManifest(text);
    if (!read.ok) throw new FormatError({ message: read.reason, context: { what: "manifest" } });
    this.#text = text;
    this.#manifest = read.manifest;
    return read.manifest;
  }

  /**
   * The parsed faces manifest for `text`, read once while the text stays the same.
   */
  #readFaces(text: string): FacesManifest {
    if (this.#faceManifest !== null && this.#faceText === text) return this.#faceManifest;
    const read = readFacesManifest(text);
    if (!read.ok) throw new FormatError({ message: read.reason, context: { what: "manifest" } });
    this.#faceText = text;
    this.#faceManifest = read.manifest;
    return read.manifest;
  }
}

/**
 * The context of the refusal a build without a set of fonts gives.
 */
const NO_FONTS = { what: "fonts" } as const;

/**
 * The refusal of a font the app does not carry, in the same words either way: an id that is not
 * a font's at all is an ArgumentError, and one the manifest does not list is a NotFoundError.
 */
function notCarried(malformed: boolean): ArgumentError | NotFoundError {
  const message = "not a font the app carries";
  return malformed
    ? new ArgumentError({ message, context: { argument: "id" } })
    : new NotFoundError({ message, context: { what: "font" } });
}
