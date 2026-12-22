/**
 * @module
 * The page's end of the faces handed over a slice at a time (ADR-0261, ADR-0415): the port
 * `cjkFontLoader.ts` works through, made from the page's bound function, its head, its hashing and
 * its font set, and the call that wires it to the canvas, so the canvas faces' first load is asked
 * for as the page starts and text measured in a character past it asks for the face holding it. Everything is read
 * from the scope and document it is given, so a test gives fakes.
 */
import { FIRST_LOAD_SLICES, PAGE_FONTS_BINDING, PAGE_FONTS_META } from "@notorious/protocol";
import { fontsChanged, onFontDemand } from "@notorious/canvas";
import { boundFunction } from "./pageBindings.ts";
import { CjkFontLoader, type CjkFontPort } from "./cjkFontLoader.ts";
import { sha256Base64Of } from "./sha256.ts";
import { IOError, NotSupportedError } from "@notorious/validation/errors";
import type { BoundFunction } from "./pageBindings.ts";

/**
 * What the app's font binding answers for `what`. The binding is the channel to the core, so a
 * failure of its own, whatever it threw, is an IOError with that failure as its cause: the font is
 * not handed over and the text keeps the system's face.
 */
export async function handedOver(bound: BoundFunction, what: string): Promise<unknown> {
  try {
    return await bound(what);
  } catch (error) {
    throw new IOError({
      message: "the core did not hand over the font",
      part: "page",
      cause: error,
    });
  }
}

/**
 * The part of a document the port reads: its head's meta elements.
 */
export interface FontDocument {
  querySelector(selectors: string): { getAttribute(name: string): string | null } | null;
}

/**
 * Registers a face in the page's font set; resolves once it is loaded.
 */
export type FaceAdder = (family: string, bytes: Uint8Array, range: string) => Promise<void>;

/**
 * The hash the document's head names for the fonts' manifest: a base64 SHA-256, or undefined.
 */
export function expectedFontsHash(document: FontDocument): string | undefined {
  const content = document.querySelector(`meta[name="${PAGE_FONTS_META}"]`)
    ?.getAttribute("content");
  return typeof content === "string" && /^[A-Za-z0-9+/]{43}=$/.test(content) ? content : undefined;
}

/**
 * Adds a face to the page's font set from the browser: a `FontFace` over the bytes, for the
 * characters in `range`, loaded before it is added so it is ready when text asks for it.
 */
export async function browserFaceAdder(
  family: string,
  bytes: Uint8Array,
  range: string,
): Promise<void> {
  const face = new FontFace(family, new Uint8Array(bytes), {
    style: "normal",
    weight: "100 900",
    unicodeRange: range,
  });
  await face.load();
  document.fonts.add(face);
}

/**
 * The port for a page: `scope` is the window (its bound functions, `crypto`, `navigator`),
 * `document` its document and `addFace` how a face is registered.
 */
export function pageFontPort(
  scope: object,
  document: FontDocument,
  addFace: FaceAdder,
  changed: () => void,
): CjkFontPort {
  return {
    request: async (what) => {
      // Looked up at each request, so a binding that arrives late is still found.
      const bound = boundFunction(scope, PAGE_FONTS_BINDING);
      if (bound === undefined) {
        throw new NotSupportedError({
          message: "the app does not offer the CJK fonts",
          part: "page",
        });
      }
      return await handedOver(bound, what);
    },
    expectedManifestHash: () => expectedFontsHash(document),
    sha256: (bytes) => sha256Base64Of(bytes, scope),
    addFace,
    language: () => {
      const navigator: unknown = Reflect.get(scope, "navigator");
      return typeof navigator === "object" && navigator !== null
        ? Reflect.get(navigator, "language")
        : undefined;
    },
    changed,
    now: () => Date.now(),
  };
}

/**
 * Starts bringing the sliced faces in: the canvas faces' first load at once (ADR-0415), then the
 * slices holding the characters of the text the canvas measures, draws or exports in each CSS
 * font family list; answers the function that stops it. A page outside the app (no bound
 * function) or in a browser with no `FontFace` leaves that text in the next face of its stack.
 */
export function installCjkFonts(scope: object, document: FontDocument): () => void {
  if (typeof Reflect.get(scope, "FontFace") !== "function") return () => {};
  const loader = new CjkFontLoader(pageFontPort(scope, document, browserFaceAdder, fontsChanged));
  loader.preload(FIRST_LOAD_SLICES);
  // An export waits on the answer, so it paints once the slices its text needs are in.
  return onFontDemand((family, text) => {
    loader.want(text, family);
    return loader.idle();
  });
}
