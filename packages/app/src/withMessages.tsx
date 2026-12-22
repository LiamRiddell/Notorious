/**
 * @module
 * Holds a screen back until the English messages it says have arrived (ADR-0275). A screen that
 * is rarely open keeps its messages in a slice that the page's second script carries, so the
 * first script stays small; opening the screen asks for the slice, and the screen draws once it
 * is in (at once in tests and Storybook, where every slice is in hand). If the slice cannot be
 * had the screen draws anyway, showing ids, so a refused script never leaves a blank window.
 */
import type { ReactNode } from "react";
import { useMessagesReady } from "./language.ts";
import type { SliceName } from "./messages/lazy.ts";

/**
 * Draws `children` once the messages of `slice` are in, and nothing before that.
 */
export function WithMessages(
  props: { readonly slice: SliceName; readonly children: ReactNode },
): ReactNode {
  return useMessagesReady(props.slice) ? props.children : null;
}
