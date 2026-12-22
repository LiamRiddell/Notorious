/**
 * @module
 * The web page previews this window shows (ADR-0433): what `app.link.preview` answers for each
 * link card's address, held while the window is open, each picture shown from a `blob:` address
 * made from the core's checked bytes, never a remote one.
 *
 * - **Who may make this device fetch** (security review M3): a card the person on this device
 *   added reads in `auto`, fetching once when nothing is kept; any other card, one someone else, a
 *   synced device or an agent added, reads in `cached`, showing only what this device already
 *   keeps, until the person asks with Load preview or Refresh preview, which read in `refresh`.
 *   Those two buttons call this window's store directly, never a registered command, so no
 *   agent's command can make a device fetch.
 * - **Never blank.** A read that answers nothing, or fails, keeps the preview already shown.
 * - **Bounded.** At most `MAX_SHOWN` pictures are held, the oldest let go first, and one read per
 *   address runs at a time.
 */
import { useEffect } from "react";
import { create } from "zustand";
import {
  LINK_PREVIEW_READ,
  type LinkPreviewMode,
  type LinkPreviewView,
} from "@notorious/protocol/linkPreview";
import type { Bridge } from "./bridge.ts";
import { useAppStore } from "./store/appStore.ts";
import { logFailure } from "@notorious/validation/errorReports";
import { base64ToBytes } from "./base64.ts";

/**
 * The most pictures held at once; the oldest are let go first.
 */
export const MAX_SHOWN = 60;

/**
 * A preview as a card shows it: its text, and its picture as an address this window made.
 */
export interface ShownLinkPreview {
  readonly title: string;
  readonly description: string;
  readonly site: string;
  readonly picture: string | null;
}

/**
 * What the directory needs: reading a preview from the core, making and letting go of a picture's
 * address, and telling the cards something changed.
 */
export interface LinkPreviewPorts {
  read(href: string, mode: LinkPreviewMode): Promise<LinkPreviewView | null>;
  address(bytes: Uint8Array, type: string): string;
  revoke(url: string): void;
  changed(): void;
}

/**
 * The previews this window holds, by address.
 */
export class LinkPreviewDirectory {
  readonly #ports: LinkPreviewPorts;
  readonly #known = new Map<string, ShownLinkPreview | null>();
  readonly #asking = new Map<string, LinkPreviewMode>();

  constructor(ports: LinkPreviewPorts) {
    this.#ports = ports;
  }

  /**
   * The preview held for `href`: undefined while none was asked for, null when the core had none.
   */
  get(href: string): ShownLinkPreview | null | undefined {
    return this.#known.get(href);
  }

  /**
   * Whether a read of `href` is running.
   */
  asking(href: string): boolean {
    return this.#asking.has(href);
  }

  /**
   * Asks the core for `href`'s preview in `mode`, unless one was asked for in this mode or a
   * stronger one already: `cached` and `auto` once a window, `refresh` each time the person asks.
   */
  request(href: string, mode: LinkPreviewMode): void {
    if (this.#asking.get(href) === "refresh") return;
    // `cached` and `auto` are each asked once a window; `refresh` whenever the person asks.
    if (mode !== "refresh") {
      const key = `${mode} ${href}`;
      if (this.#asked.has(key)) return;
      this.#asked.add(key);
    }
    this.#asking.set(href, mode);
    this.#ports.changed();
    this.#ports.read(href, mode).then(
      (view) => this.#hold(href, view),
      (error: unknown) => {
        // A read that fails keeps what is shown; the failure goes to the log.
        logFailure(error);
        this.#hold(href, null);
      },
    );
  }

  readonly #asked = new Set<string>();

  /**
   * Lets every held picture go, for a board closed or previews turned off.
   */
  clear(): void {
    for (const shown of this.#known.values()) if (shown?.picture) this.#ports.revoke(shown.picture);
    this.#known.clear();
    this.#asking.clear();
    this.#asked.clear();
    this.#ports.changed();
  }

  /**
   * Holds what the core answered for `href`: a preview replaces the one shown, nothing keeps it.
   */
  #hold(href: string, view: LinkPreviewView | null): void {
    this.#asking.delete(href);
    const before = this.#known.get(href);
    if (view === null) {
      if (before === undefined) this.#known.set(href, null);
      this.#ports.changed();
      return;
    }
    // A picture whose data is not base64 is shown as none, as a card with no picture is.
    const bytes = view.picture === null ? null : base64ToBytes(view.picture.data);
    const picture = view.picture === null || bytes === null
      ? null
      : this.#ports.address(bytes, view.picture.type);
    if (before?.picture) this.#ports.revoke(before.picture);
    this.#known.delete(href);
    this.#known.set(href, {
      title: view.title,
      description: view.description,
      site: view.site,
      picture,
    });
    this.#bound();
    this.#ports.changed();
  }

  /**
   * Lets the oldest pictures go past MAX_SHOWN.
   */
  #bound(): void {
    let pictures = [...this.#known.values()].filter((shown) => shown?.picture).length;
    for (const [href, shown] of this.#known) {
      if (pictures <= MAX_SHOWN) break;
      if (!shown?.picture) continue;
      this.#ports.revoke(shown.picture);
      this.#known.delete(href);
      pictures--;
    }
  }
}

/**
 * How a card's preview may be read (security review M3): `auto` for a card the person on this
 * device added, `cached` for any other (someone else's, a synced device's under another name, an
 * agent's, or one with no stamp at all).
 */
export function previewModeFor(
  created: { readonly kind: string; readonly name: string } | undefined,
  person: string | undefined,
): LinkPreviewMode {
  if (created === undefined || person === undefined || person.trim() === "") return "cached";
  return created.kind === "person" && created.name === person ? "auto" : "cached";
}

const useRevision = create<{ readonly revision: number; bump(): void }>()((set) => ({
  revision: 0,
  bump: () => set((state) => ({ revision: state.revision + 1 })),
}));

let bridge: Bridge | null = null;

/**
 * The window's previews, read through the core.
 */
export const linkPreviews: LinkPreviewDirectory = new LinkPreviewDirectory({
  read: async (href, mode) => {
    if (bridge === null) return null;
    const answer = await bridge.command("app.link.preview", { href, mode }, LINK_PREVIEW_READ);
    return answer.preview;
  },
  address: (bytes, type) => URL.createObjectURL(new Blob([bytes.slice().buffer], { type })),
  revoke: (url) => URL.revokeObjectURL(url),
  changed: () => useRevision.getState().bump(),
});

/**
 * Connects the previews to the core; answers how to let go.
 */
export function attachLinkPreviews(next: Bridge): () => void {
  bridge = next;
  return () => {
    if (bridge === next) bridge = null;
    linkPreviews.clear();
  };
}

/**
 * What a link card shows of its page's preview, and whether it is being read: read in the mode
 * `previewModeFor` gives while Link previews is on, nothing while it is off.
 */
export function useLinkPreview(
  href: string | undefined,
  created: { readonly kind: string; readonly name: string } | undefined,
): {
  readonly preview: ShownLinkPreview | null;
  readonly loading: boolean;
  readonly own: boolean;
  readonly on: boolean;
} {
  const on = useAppStore((state) => state.app?.preferences?.linkPreviews === "on");
  const person = useAppStore((state) => state.app?.person);
  useRevision((state) => state.revision);
  const mode = previewModeFor(created, person);
  useEffect(() => {
    if (on && href !== undefined) linkPreviews.request(href, mode);
  }, [on, href, mode]);
  if (!on || href === undefined) return { preview: null, loading: false, own: mode === "auto", on };
  return {
    preview: linkPreviews.get(href) ?? null,
    loading: linkPreviews.asking(href),
    own: mode === "auto",
    on,
  };
}
