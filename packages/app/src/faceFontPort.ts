/**
 * @module
 * The page's end of the block faces (ADR-0263): the port `faceFontLoader.ts` works through, made
 * from the page's bound function, its head, its hashing and its font set, and the call that wires
 * it to the canvas so a typeface the canvas is about to measure or draw in brings in the files
 * holding its text. Everything is read from the scope and document it is given, so a test gives
 * fakes.
 */
import { PAGE_FACES_META, PAGE_FONTS_BINDING } from "@notorious/protocol";
import { fontsChanged, onFontDemand } from "@notorious/canvas";
import { boundFunction } from "./pageBindings.ts";
import { type FontDocument, handedOver } from "./cjkFontPort.ts";
import { NotSupportedError } from "@notorious/validation/errors";
import { FaceFontLoader, type FaceFontPort } from "./faceFontLoader.ts";
import { sha256Base64Of } from "./sha256.ts";

/**
 * Registers a face in the page's font set; resolves once it is loaded.
 */
export type WeightedFaceAdder = (
  family: string,
  bytes: Uint8Array,
  range: string,
  weight: string,
) => Promise<void>;

/**
 * The hash the document's head names for the faces' manifest: a base64 SHA-256, or undefined.
 */
export function expectedFacesHash(document: FontDocument): string | undefined {
  const content = document.querySelector(`meta[name="${PAGE_FACES_META}"]`)
    ?.getAttribute("content");
  return typeof content === "string" && /^[A-Za-z0-9+/]{43}=$/.test(content) ? content : undefined;
}

/**
 * Adds a face to the page's font set from the browser: a `FontFace` over the bytes, at `weight`,
 * for the characters in `range`, loaded before it is added so it is ready when text asks for it.
 */
export async function browserWeightedFaceAdder(
  family: string,
  bytes: Uint8Array,
  range: string,
  weight: string,
): Promise<void> {
  const face = new FontFace(family, new Uint8Array(bytes), {
    style: "normal",
    weight,
    unicodeRange: range,
  });
  await face.load();
  document.fonts.add(face);
}

/**
 * The port for a page: `scope` is the window (its bound functions and `crypto`), `document` its
 * document and `addFace` how a face is registered.
 */
export function pageFacePort(
  scope: object,
  document: FontDocument,
  addFace: WeightedFaceAdder,
  changed: () => void,
): FaceFontPort {
  return {
    request: async (what) => {
      // Looked up at each request, so a binding that arrives late is still found.
      const bound = boundFunction(scope, PAGE_FONTS_BINDING);
      if (bound === undefined) {
        throw new NotSupportedError({
          message: "the app does not offer the block faces",
          part: "page",
        });
      }
      return await handedOver(bound, what);
    },
    expectedManifestHash: () => expectedFacesHash(document),
    sha256: (bytes) => sha256Base64Of(bytes, scope),
    addFace,
    changed,
    now: () => Date.now(),
  };
}

/**
 * Starts bringing the block faces in for the typefaces and text the canvas is about to draw;
 * answers the function that stops it. A page outside the app (no bound function), without a
 * manifest named in its head, or in a browser with no `FontFace`, leaves those faces to the
 * system's, which is also what draws a text until its file arrives.
 */
export function installFaceFonts(scope: object, document: FontDocument): () => void {
  if (typeof Reflect.get(scope, "FontFace") !== "function") return () => {};
  if (expectedFacesHash(document) === undefined) return () => {};
  const loader = new FaceFontLoader(
    pageFacePort(scope, document, browserWeightedFaceAdder, fontsChanged),
  );
  return onFontDemand((family, text) => loader.want(family, text));
}
