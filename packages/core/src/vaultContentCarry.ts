/**
 * @module
 * The core's calls that move a content document's plain value from one vault to another (#1674,
 * ADR-0438 addendum): the source vault's worker answers the value as JSON text, within the carry
 * limits, and the destination vault's worker makes a new document from it, reading the text again
 * as the type's own value before it writes anything. Each answer is read through its schema, so a
 * worker that answers the wrong shape is refused by name.
 */
import { ownField } from "@notorious/validation";
import { CONTENT_CARRIED_ANSWER } from "./contentReadAnswers.ts";
import { VaultAnswerError } from "./vaultAnswerError.ts";
import { readVaultAnswer, type VaultThread } from "./vaultThread.ts";

/**
 * A content document's plain value as the source vault carries it out.
 */
export interface CarriedContent {
  readonly type: string;
  readonly version: number;
  readonly entries: number;
  readonly json: string;
}

/**
 * Who makes a document, for its asset's entry.
 */
export interface ContentMakerRequest {
  readonly name: string;
  readonly addedBy: string;
  readonly project: string | null;
}

/**
 * Reads a content document's plain value as JSON text, to be made again in another vault: the
 * value crosses a thread only whole and within the carry limits, else the vault refuses
 * `limit.exceeded` with its count. A source the vault does not hold is refused
 * `vault.unknown-content`.
 */
export async function carryContent(thread: VaultThread, source: string): Promise<CarriedContent> {
  const reply = await thread.assetRequest({ type: "vault.content.carry", source });
  return readVaultAnswer(CONTENT_CARRIED_ANSWER, reply, "carried content");
}

/**
 * Makes a new content document from a plain value another vault carried and registers its asset.
 * The vault reads the text as the type's own value before it writes anything and refuses
 * `vault.content-refused` or `limit.exceeded` otherwise. Answers the copy's id and type.
 */
export async function acceptContent(
  thread: VaultThread,
  carried: CarriedContent,
  request: ContentMakerRequest,
): Promise<{ readonly asset: string; readonly type: string }> {
  const reply = await thread.assetRequest({
    type: "vault.content.accept",
    contentType: carried.type,
    version: carried.version,
    json: carried.json,
    ...request,
  });
  const document = ownField(reply, "document");
  const type = ownField(reply, "type");
  if (typeof document !== "string" || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(document)) {
    throw new VaultAnswerError("the vault answered without the copy's id");
  }
  if (typeof type !== "string" || type === "") {
    throw new VaultAnswerError("the vault answered without the copy's type");
  }
  return { asset: document, type };
}
