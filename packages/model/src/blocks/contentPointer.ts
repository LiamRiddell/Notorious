/**
 * @module
 * A heavy block's pointer at its content document on the board index (ADR-0404 §2, #1663): the
 * plain value `content: { asset }` on the block's map, written whole. Only a kind whose definition
 * names the content types it accepts (`fields.content`) holds one; every other kind refuses it on
 * write and reads none. A stored value that is not exactly one own `asset` that is an asset id
 * reads as none and is never rewritten by a read. Who may write which pointer is the collaboration
 * server's check (`pointerGate.ts`); the board only keeps the shape.
 */
import { check } from "@notorious/validation";
import { CONTENT_POINTER, type ContentPointer } from "@notorious/protocol/contentPointer";
import type { BlockKind } from "@notorious/protocol";
import { blockDefinition } from "./registry.ts";

/**
 * The key a block's pointer is stored under.
 */
export const CONTENT_KEY = "content";

/**
 * The content types `kind` accepts a pointer to, empty for a kind that takes none.
 */
export function acceptedContent(kind: string): readonly string[] {
  return blockDefinition(kind)?.fields.content ?? [];
}

/**
 * A stored pointer as a read sees it: the pointer for a kind that takes content, or nothing.
 */
export function readContentPointer(kind: string, stored: unknown): { content?: ContentPointer } {
  if (acceptedContent(kind).length === 0) return {};
  const read = check(CONTENT_POINTER, stored);
  return read.ok ? { content: { asset: read.value.asset } } : {};
}

/**
 * A pointer given from outside, checked: null when none is given, or the refusal's message for a
 * kind that takes no content or a value that is not exactly `{ asset }` with an asset id, which
 * the board throws as `bad_block`.
 */
export function checkContentPointer(
  kind: BlockKind,
  content: unknown,
): { readonly pointer: ContentPointer | null } | { readonly refused: string } {
  if (content === undefined || content === null) return { pointer: null };
  const noun = blockDefinition(kind)?.noun.indefinite ?? "this block";
  if (acceptedContent(kind).length === 0) {
    return { refused: `content: ${noun} holds no content document` };
  }
  const read = check(CONTENT_POINTER, content);
  if (!read.ok) return { refused: "content: must be { asset } with an asset id" };
  return { pointer: { asset: read.value.asset } };
}
