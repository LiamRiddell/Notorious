/**
 * @module
 * A document folder's `doc.json` (docs/architecture/vault-format.md): the kinds a vault holds, the
 * format this build reads and writes, and the error of a document that cannot be opened or saved.
 */
import { CONTENT_NAME_PATTERN } from "@notorious/model";
import { StorageMissingError, type VaultStorage } from "@notorious/storage";
import { FormatError } from "@notorious/validation/errors";
import { fieldsOf, type Infer, oneOf, optional, text } from "@notorious/validation";
import { sha256Hex } from "./files.ts";
import { FORMAT, readFormatFile } from "./formatFile.ts";

/**
 * The document kinds a vault holds.
 */
export const DOCUMENT_KINDS = [
  "board",
  "tree",
  "threads",
  "thread",
  "content",
  "assets",
] as const;
/**
 * A document's kind.
 */
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/**
 * The doc.json format this build reads and writes.
 */
export const DOCUMENT_FORMAT = 1;

/**
 * What `doc.json` holds.
 */
export type DocumentManifest = Infer<typeof DOCUMENT_MANIFEST>;

/**
 * Why a document could not be opened or saved.
 */
export type DocumentProblem = "not_a_document" | "bad_manifest" | "newer_format" | "bad_id";

/**
 * A document that could not be opened or saved, with the reason.
 */
export class DocumentError extends FormatError {
  readonly problem: DocumentProblem;

  constructor(
    problem: DocumentProblem,
    message: string,
    options: { readonly cause?: unknown } = {},
  ) {
    super({
      code: "vault.document-unreadable",
      message,
      context: { problem },
      cause: options.cause,
    });
    this.name = "DocumentError";
    this.problem = problem;
  }
}

/**
 * Why a `doc.json` is refused for its type.
 */
export const NAMES_A_TYPE = "only a content document names a type, and it must name one";

/**
 * What `doc.json` holds. Fields a newer build adds are left unread.
 */
const DOCUMENT_MANIFEST = fieldsOf({
  kind: oneOf(
    DOCUMENT_KINDS,
    undefined,
    "must be a kind this build knows (board, tree, threads, thread, content or assets)",
  ),
  format: FORMAT,
  // A content document's type (ADR-0404 §2): the authority for which plugin reads it.
  type: optional(text({ max: 32, pattern: CONTENT_NAME_PATTERN, description: "A content type" })),
});

/**
 * Reads and checks the text of a `doc.json`.
 */
export function parseDocumentManifest(text: string): DocumentManifest {
  const read = readFormatFile(text, "doc.json", DOCUMENT_MANIFEST, DOCUMENT_FORMAT);
  if (read.ok) {
    // A content document names its type, and only a content document names one.
    if ((read.value.kind === "content") !== (read.value.type !== undefined)) {
      throw new DocumentError("bad_manifest", NAMES_A_TYPE);
    }
    return read.value;
  }
  if (read.problem === "newer_format") {
    throw new DocumentError(
      "newer_format",
      `this document uses format ${read.format}, made by a newer Notorious; this version reads up to ${DOCUMENT_FORMAT}`,
    );
  }
  throw new DocumentError("bad_manifest", read.message);
}

/**
 * Reads and parses a document folder's `doc.json`, refusing a folder that has none.
 */
export async function readManifest(
  storage: VaultStorage,
  folder: string,
): Promise<{ manifest: DocumentManifest; sha256: string }> {
  let bytes: Uint8Array;
  try {
    bytes = await storage.read(`${folder}/doc.json`);
  } catch (error) {
    if (error instanceof StorageMissingError) {
      throw new DocumentError("not_a_document", `${folder} has no doc.json`);
    }
    throw error;
  }
  // The bytes' hash is what this replica's chunks vouch for (ADR-0444).
  const manifest = parseDocumentManifest(MANIFEST_DECODER.decode(bytes));
  return { manifest, sha256: await sha256Hex(bytes) };
}

const MANIFEST_DECODER = new TextDecoder("utf-8", { ignoreBOM: true });
