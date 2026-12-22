/**
 * @module
 * Shared builders for the dev feedback tests.
 */
import { join } from "@std/path";
import type { FeedbackCapture } from "../schema.ts";
import { FeedbackStore } from "../store.ts";

/**
 * A valid capture whose comment and selector can be set.
 */
export function capture(
  comment = "The save button is too small",
  selector = "button#save",
): FeedbackCapture {
  // A complete, valid capture; the tests change only the comment and the selector.
  return {
    comment,
    capturedAt: "2026-12-06T10:00:00.000Z",
    page: {
      url: "/",
      title: "Notorious",
      screen: "board",
      boardId: "b1",
      panel: "regions: toolbar",
    },
    theme: "light",
    viewport: { width: 1200, height: 900, pixelRatio: 1 },
    element: {
      selector,
      tag: "button",
      role: "button",
      name: "Save",
      snippet: "Save",
      box: { x: 10, y: 20, width: 80, height: 32 },
      pointer: { x: 12, y: 24 },
      attributes: { id: "save", "data-variant": "default", "data-size": "default" },
    },
    styles: { color: "rgb(0, 0, 0)" },
  };
}

/**
 * A store in a fresh temporary folder, and a function that removes the folder.
 */
export async function temporaryStore(
  clock?: () => Date,
): Promise<{ store: FeedbackStore; root: string; done: () => Promise<void> }> {
  const base = await Deno.makeTempDir({ prefix: "notorious-feedback-" });
  const root = join(base, ".feedback");
  const store = new FeedbackStore(root, clock === undefined ? {} : { now: clock });
  await store.open();
  return { store, root, done: () => Deno.remove(base, { recursive: true }) };
}
