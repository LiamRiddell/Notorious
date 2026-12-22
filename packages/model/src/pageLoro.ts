/**
 * @module
 * The page's stand-in for Loro (ADR-0493, amended by ADR-0507). The page never holds a document:
 * every edit goes to the collaboration server and every read comes back as plain data. Some
 * modules the page imports mention Loro's classes in code the page does not run (the schema
 * migrations, for one), so `tools/bundlePage.ts` maps `loro-crdt` to this file when it bundles the
 * page. The library's own builds start WebAssembly when they load, which the page's content
 * security policy refuses (it has no `wasm-unsafe-eval`), and the inline build holds the module as
 * 4.8 MB of text besides. A page that did ask for a document would fail here, by name, and never
 * start a second copy of the document that disagreed with the server's.
 *
 * Every name any module imports from `loro-crdt` is exported here; a test holds the two lists
 * together.
 */
import { NotSupportedError } from "@notorious/validation/errors";

/**
 * Refuses, by the name of what was asked for: the page holds no Loro document.
 */
function refuse(name: string): never {
  throw new NotSupportedError({
    message: `${name} is not in the page: documents are held by the collaboration server`,
    part: "page",
  });
}

/**
 * Stands in for Loro's document class, so an `instanceof` check in code the page runs is false and
 * building one is refused.
 */
class LoroDocumentStandIn {
  constructor() {
    refuse("LoroDoc");
  }
}

/**
 * Stands in for Loro's map container.
 */
export class LoroMap {
  constructor() {
    refuse("LoroMap");
  }
}

/**
 * Stands in for Loro's list container.
 */
export class LoroList {
  constructor() {
    refuse("LoroList");
  }
}

/**
 * Stands in for Loro's text container.
 */
export class LoroText {
  constructor() {
    refuse("LoroText");
  }
}

/**
 * Stands in for Loro's tree container.
 */
export class LoroTree {
  constructor() {
    refuse("LoroTree");
  }
}

/**
 * Stands in for Loro's version vector.
 */
export class VersionVector {
  constructor() {
    refuse("VersionVector");
  }
}

/**
 * Refuses: the page reads no import blob.
 */
export function decodeImportBlobMeta(): never {
  return refuse("decodeImportBlobMeta");
}

/**
 * The document class under the library's own name, which other modules import. The class is
 * declared under a full name, and the library's spelling is only the name it is exported by.
 */
export { LoroDocumentStandIn as LoroDoc };
