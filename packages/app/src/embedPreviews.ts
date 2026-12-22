/**
 * @module
 * The titles and thumbnails of video link cards on the board (#182, ADR-0268), as the page holds
 * them. The core fetches and keeps them, and only while Link previews is on; the page asks the
 * core with `app.embed.preview` for the cards it draws close up, reads every answer through the
 * Core API's schema again, and turns the thumbnail's checked bytes into a `blob:` address the card
 * shows as an `<img>`. Nothing the page shows comes from a remote address: the page's content
 * policy still loads images from `data:` and `blob:` only, and the title is plain text.
 *
 * At most `MAX_READS` reads run at once and `MAX_WAITING` wait; the pictures held are bounded by
 * `MAX_SHOWN`, the oldest let go (their addresses revoked) first; a card that has no preview is
 * remembered as such, so a board of 200 video links asks once for each, and turning the setting
 * off, or closing the board, lets every picture go.
 *
 * ```mermaid
 * flowchart LR
 *   CARD["A video link card drawn close up"] --> KEY["readEmbed: provider and id"]
 *   KEY --> KNOWN{"known?"}
 *   KNOWN -->|"yes"| SHOWN["Title and blob picture"]
 *   KNOWN -->|"no"| READ["app.embed.preview, 2 at a time"] --> CHECK["EMBED_PREVIEW schema again"] --> BLOB["bytes to a blob address"] --> SHOWN
 * ```
 */
import { EMBED_PREVIEW, type EmbedPreviewView, readEmbed } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";
import { base64ToBytes } from "./base64.ts";
import { BridgeError } from "./bridge.ts";

/**
 * The most reads that run at once.
 */
export const MAX_READS = 2;

/**
 * The most reads that wait for their turn.
 */
export const MAX_WAITING = 30;

/**
 * The most previews held at once; the oldest are let go first.
 */
export const MAX_SHOWN = 60;

/**
 * What a card shows: the provider's title as plain text and the address of its thumbnail, either
 * of which may be missing.
 */
export interface ShownPreview {
  readonly title: string;
  readonly picture: string | null;
}

/**
 * What the directory needs from the page.
 */
export interface EmbedPreviewPorts {
  /**
   * The core's answer to `app.embed.preview` for `href`, as it came; a core that cannot be
   * reached answers by throwing.
   */
  read(href: string): Promise<unknown>;
  /**
   * An address the page can show the thumbnail `bytes` of `type` at, and letting one go.
   */
  address(bytes: Uint8Array, type: string): string;
  revoke(url: string): void;
  /**
   * Something the cards show changed.
   */
  changed(): void;
}

/**
 * The key a card's preview is held under: the provider and the video's id, or undefined for an
 * address that is not a listed video's.
 */
export function previewKey(href: unknown): string | undefined {
  const embed = readEmbed(href);
  return embed === undefined ? undefined : `${embed.provider}:${embed.id}`;
}

/**
 * A preview as the core answered it, read again here, or null when it is none or is not a
 * preview.
 */
export function keptEmbedPreview(answer: unknown): EmbedPreviewView | null {
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return null;
  if (!Object.hasOwn(answer, "preview")) return null;
  const read = check(EMBED_PREVIEW, Reflect.get(answer, "preview"));
  return read.ok ? read.value : null;
}

/**
 * The previews of the video link cards this page has asked the core for.
 */
export class EmbedPreviewDirectory {
  readonly #ports: EmbedPreviewPorts;
  readonly #known = new Map<string, ShownPreview | null>();
  readonly #asking = new Set<string>();
  readonly #waiting: Array<{ readonly key: string; readonly href: string }> = [];
  #generation = 0;
  #running = 0;

  constructor(ports: EmbedPreviewPorts) {
    this.#ports = ports;
  }

  /**
   * The preview held for the card at `href`: undefined while none is known yet, null when the
   * core had none for it.
   */
  get(href: unknown): ShownPreview | null | undefined {
    const key = previewKey(href);
    return key === undefined ? null : this.#known.get(key);
  }

  /**
   * Asks the core for the preview of the card at `href`, unless one is known, being asked for or
   * the address is no listed video's. Past the waiting limit nothing is asked, and the card asks
   * again when it is next drawn.
   */
  request(href: unknown): void {
    const key = previewKey(href);
    if (key === undefined || typeof href !== "string") return;
    if (this.#known.has(key) || this.#asking.has(key)) return;
    if (this.#waiting.length >= MAX_WAITING) return;
    this.#asking.add(key);
    this.#waiting.push({ key, href });
    this.#pump();
  }

  /**
   * Lets every preview go, with its address, and forgets what was asked: the setting was turned
   * off, or the board closed. Reads still running are not shown when they end.
   */
  clear(): void {
    this.#generation += 1;
    this.#waiting.length = 0;
    this.#asking.clear();
    const held = [...this.#known.values()];
    this.#known.clear();
    for (const shown of held) {
      if (shown !== null && shown.picture !== null) this.#ports.revoke(shown.picture);
    }
    if (held.length > 0) this.#ports.changed();
  }

  /**
   * How many previews are held, those with none included.
   */
  get size(): number {
    return this.#known.size;
  }

  #pump(): void {
    while (this.#running < MAX_READS) {
      const next = this.#waiting.shift();
      if (next === undefined) return;
      this.#running += 1;
      void this.#run(next.key, next.href).finally(() => {
        this.#running -= 1;
        this.#pump();
      });
    }
  }

  async #run(key: string, href: string): Promise<void> {
    const generation = this.#generation;
    let preview: EmbedPreviewView | null = null;
    try {
      preview = keptEmbedPreview(await this.#ports.read(href));
    } catch (error) {
      // The core out of reach, or a preview that does not read: none is shown.
      ignoreExpected(error, BridgeError, FormatError);
      preview = null;
    }
    // A board closed or a setting turned off while the read ran: nothing is shown for it.
    if (generation !== this.#generation) return;
    this.#asking.delete(key);
    this.#hold(key, preview === null ? null : this.#shown(preview));
  }

  #shown(preview: EmbedPreviewView): ShownPreview {
    const picture = preview.picture;
    const bytes = picture === null ? null : base64ToBytes(picture.data);
    const url = picture === null || bytes === null
      ? null
      : this.#ports.address(bytes, picture.type);
    return { title: preview.title, picture: url };
  }

  #hold(key: string, shown: ShownPreview | null): void {
    this.#known.delete(key);
    this.#known.set(key, shown);
    while (this.#known.size > MAX_SHOWN) {
      const oldest = this.#known.keys().next();
      if (oldest.done === true) break;
      const gone = this.#known.get(oldest.value);
      this.#known.delete(oldest.value);
      if (gone !== undefined && gone !== null && gone.picture !== null) {
        this.#ports.revoke(gone.picture);
      }
    }
    this.#ports.changed();
  }
}
