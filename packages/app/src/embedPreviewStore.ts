/**
 * @module
 * The page's one directory of video link previews and the hook link cards read it through (#182,
 * ADR-0268). The app attaches the bridge once; a card drawn close up asks for its preview only
 * while Link previews is on, and shows what the directory holds. Turning the setting off lets
 * every picture go and the cards draw as plain link cards again.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { EMBED_PREVIEW_READ } from "@notorious/protocol";
import { type Bridge, BridgeError } from "./bridge.ts";
import { EmbedPreviewDirectory, previewKey, type ShownPreview } from "./embedPreviews.ts";
import { useAppStore } from "./store/appStore.ts";

/**
 * A counter that changes whenever a preview is held or let go, so cards read the directory again.
 */
const useRevision = create<{ readonly revision: number; bump(): void }>()((set) => ({
  revision: 0,
  bump: () => set((state) => ({ revision: state.revision + 1 })),
}));

let bridge: Bridge | null = null;

/**
 * The page's directory: its reads go to the attached bridge, and none is made before one is.
 */
export const embedPreviews: EmbedPreviewDirectory = new EmbedPreviewDirectory({
  read: (href) =>
    bridge === null
      ? Promise.reject(
        new BridgeError("the core is not connected", undefined, { cause: undefined }),
      )
      : bridge.command("app.embed.preview", { href }, EMBED_PREVIEW_READ),
  address: (bytes, type) => URL.createObjectURL(new Blob([bytes.slice().buffer], { type })),
  revoke: (url) => URL.revokeObjectURL(url),
  changed: () => useRevision.getState().bump(),
});

/**
 * Attaches the bridge reads go through; answers how to let it and every preview go.
 */
export function attachEmbedPreviews(next: Bridge): () => void {
  bridge = next;
  return () => {
    if (bridge === next) bridge = null;
    embedPreviews.clear();
  };
}

/**
 * Whether Link previews is on, as the app snapshot has it. A snapshot not loaded yet is off.
 */
export function useLinkPreviews(): boolean {
  return useAppStore((state) => state.app?.preferences?.linkPreviews === "on");
}

/**
 * What a card at `href` knows of its preview so far: `loading` while previews are on, the address
 * is a listed video's and the core has not answered yet, so the card holds the picture's place
 * with a skeleton in its final size; the preview once it is known; null while previews are off,
 * the address is no listed video's, or the core had none.
 */
export function previewState(
  on: boolean,
  href: unknown,
  known: ShownPreview | null | undefined,
): ShownPreview | null | "loading" {
  if (!on || previewKey(href) === undefined) return null;
  return known === undefined ? "loading" : known;
}

/**
 * The preview of the card at `href`, as `previewState` reads it. Asks the core once the card is
 * drawn with previews on.
 */
export function useEmbedPreviewState(href: unknown): ShownPreview | null | "loading" {
  const on = useLinkPreviews();
  useRevision((state) => state.revision);
  const key = previewKey(href);
  useEffect(() => {
    if (on && key !== undefined) embedPreviews.request(href);
  }, [on, key, href]);
  return previewState(on, href, on ? embedPreviews.get(href) : undefined);
}

/**
 * What the card at `href` shows of its provider's preview: nothing while previews are off, the
 * address is no listed video's, or none is known yet or at all. Asks the core once the card is
 * drawn with previews on.
 */
export function useEmbedPreview(href: unknown): ShownPreview | null {
  const on = useLinkPreviews();
  useRevision((state) => state.revision);
  const key = previewKey(href);
  useEffect(() => {
    if (on && key !== undefined) embedPreviews.request(href);
  }, [on, key, href]);
  return on ? embedPreviews.get(href) ?? null : null;
}

/**
 * Lets every preview go while the setting is off: the setting turned off, or never on.
 */
export function useEmbedPreviewReset(): void {
  const on = useLinkPreviews();
  useEffect(() => {
    if (!on) embedPreviews.clear();
  }, [on]);
}
