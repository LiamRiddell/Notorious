/**
 * @module
 * What a kind's card may use of the page's video link previews (#182, ADR-0268): the hook that
 * reads the preview the page holds for an address, and the shape of what it answers. A kind's view
 * reaches the page's state only through the shared folder.
 */
export { previewState, useEmbedPreview, useEmbedPreviewState } from "../../embedPreviewStore.ts";
export type { ShownPreview } from "../../embedPreviews.ts";
