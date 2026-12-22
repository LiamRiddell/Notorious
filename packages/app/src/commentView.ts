/**
 * @module
 * How this person sees comments on this device (#209, ADR-0188): whether the pins are drawn
 * (Shift+C) and whether resolved threads are shown, on the board and in the panel. Both are kept
 * with the core (ADR-0289), so they last when the app is opened again; nothing here is synced or read
 * by an agent. Anything unreadable reads as the defaults: pins shown, resolved threads hidden.
 */
import { boolean, check, object, optional } from "@notorious/validation";
import { ignoreExpected } from "@notorious/validation/errors";
import { type DeviceStorage, deviceStorage } from "./deviceStorage.ts";

/**
 * The key the comment view is kept under.
 */
export const COMMENT_VIEW_KEY = "comments.view";

/**
 * How comments are seen: the pins drawn or hidden, resolved threads shown or hidden.
 */
export interface CommentViewChoice {
  readonly shown: boolean;
  readonly resolved: boolean;
}

/**
 * The view before the person chooses: pins drawn, resolved threads hidden, as the reference
 * whiteboard starts.
 */
export const COMMENT_VIEW_DEFAULT: CommentViewChoice = Object.freeze({
  shown: true,
  resolved: false,
});

/**
 * What the kept view reads as: each field optional, a missing one being its default; a field
 * this build does not know makes the whole view read as the defaults.
 */
const KEPT_VIEW = object({ shown: optional(boolean()), resolved: optional(boolean()) });

/**
 * The comment view kept in `storage`, or the defaults for none, a storage that throws or anything
 * that does not read.
 */
export function readCommentView(
  storage: DeviceStorage | null = deviceStorage(),
): CommentViewChoice {
  try {
    const raw = storage?.getItem(COMMENT_VIEW_KEY) ?? null;
    if (raw === null || raw.length > 256) return COMMENT_VIEW_DEFAULT;
    const read = check(KEPT_VIEW, JSON.parse(raw));
    if (!read.ok) return COMMENT_VIEW_DEFAULT;
    return Object.freeze({
      shown: read.value.shown ?? COMMENT_VIEW_DEFAULT.shown,
      resolved: read.value.resolved ?? COMMENT_VIEW_DEFAULT.resolved,
    });
  } catch (error) {
    // Storage that refuses (a DOMException), or text that is not JSON (a SyntaxError): the
    // default view.
    ignoreExpected(error, DOMException, SyntaxError);
    return COMMENT_VIEW_DEFAULT;
  }
}

/**
 * Keeps the comment view in `storage`; a storage that refuses it (full, or denied) loses the
 * choice and nothing else.
 */
export function writeCommentView(
  view: CommentViewChoice,
  storage: DeviceStorage | null = deviceStorage(),
): void {
  try {
    storage?.setItem(
      COMMENT_VIEW_KEY,
      JSON.stringify({ shown: view.shown, resolved: view.resolved }),
    );
  } catch (error) {
    // A storage that refuses (a DOMException, blocked or full): the choice holds for this
    // session only.
    ignoreExpected(error, DOMException);
  }
}
