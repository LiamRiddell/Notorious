/**
 * @module
 * What a kind's card may use of the window's web page previews (ADR-0433): the hook that reads the
 * preview this device keeps for an address, in the mode its author allows, and the store a card's
 * own Load preview and Refresh preview buttons ask. A kind's view reaches the page's state only
 * through the shared folder.
 */
export { linkPreviews, previewModeFor, useLinkPreview } from "../../linkPreviewStore.ts";
export type { ShownLinkPreview } from "../../linkPreviewStore.ts";
