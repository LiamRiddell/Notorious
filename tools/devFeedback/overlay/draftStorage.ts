/// <reference lib="dom" />
/**
 * @module
 * Keeps the unsent words of the overlay in session storage, so a reload loses nothing: the draft
 * comment with its capture, and the composer's text with its reply target. Words read back are
 * checked, so a broken value is dropped.
 */
import { ownField } from "@notorious/validation";
import type { FeedbackCapture } from "../schema.ts";
import { rememberSafely } from "./dock.ts";
import { isCapture, readStored } from "./overlayHelpers.ts";

/**
 * The key a draft comment is kept under in session storage, so a reload loses nothing.
 */
export const DRAFT_KEY = "notorious.feedback.draft";

/**
 * The key the composer's unsent words and reply target are kept under in session storage.
 */
export const COMPOSER_KEY = "notorious.feedback.composer";

/**
 * The most characters of unsent words that are kept.
 */
const KEPT_CHARACTERS = 4_000;

/**
 * Keeps a draft comment and its capture.
 */
export function keepDraft(
  storage: Pick<Storage, "setItem">,
  capture: FeedbackCapture,
  text: string,
): void {
  rememberSafely(
    storage,
    DRAFT_KEY,
    JSON.stringify({ capture, text: text.slice(0, KEPT_CHARACTERS) }),
  );
}

/**
 * The kept draft comment, or null when none is kept or it is not a draft.
 */
export function savedDraft(
  storage: Pick<Storage, "getItem" | "removeItem">,
): { readonly capture: FeedbackCapture; readonly text: string } | null {
  const stored = readStored(storage, DRAFT_KEY);
  const text = ownField(stored, "text");
  const capture = ownField(stored, "capture");
  return typeof text === "string" && isCapture(capture) ? { capture, text } : null;
}

/**
 * Keeps the composer's words and reply target, or forgets them when the words are empty.
 */
export function keepComposer(
  storage: Pick<Storage, "setItem" | "removeItem">,
  text: string,
  replyTo: string | null,
): void {
  const kept = text.slice(0, KEPT_CHARACTERS);
  if (kept === "") return storage.removeItem(COMPOSER_KEY);
  rememberSafely(storage, COMPOSER_KEY, JSON.stringify({ text: kept, replyTo }));
}

/**
 * The kept composer words and reply target, or null when none are kept.
 */
export function savedComposer(
  storage: Pick<Storage, "getItem" | "removeItem">,
): { readonly text: string; readonly replyTo: string | null } | null {
  const stored = readStored(storage, COMPOSER_KEY);
  const text = ownField(stored, "text");
  const replyTo = ownField(stored, "replyTo");
  if (typeof text !== "string") return null;
  return {
    text: text.slice(0, KEPT_CHARACTERS),
    replyTo: typeof replyTo === "string" ? replyTo : null,
  };
}
