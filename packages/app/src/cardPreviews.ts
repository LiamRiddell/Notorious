/**
 * @module
 * The cached preview pictures of boards on Home's cards (#160, ADR-0266). A board that has been
 * opened and left alone on this device has a small picture of itself (ADR-0264); Home's board card
 * shows it in place of the stylised miniature; a board that has none shows the card's dotted canvas
 * alone (ADR-0567), never a made-up miniature.
 *
 * `CardPreviews` reads a board's picture through the registered command `app.board.preview.read`
 * (never from the app data folder directly), checks the answer again (`keptPreview`), and keeps an
 * address for it. Reads run at most `READS_AT_ONCE` at a time, a board is asked for once while it
 * is in flight, and at most `ADDRESSES_KEPT` addresses live at once: the least recently used is
 * let go, so a project of a thousand boards never holds a thousand pictures. A picture the core
 * cannot give, one that is damaged, or a core out of reach is none, never an error. A read that
 * fails because the core was out of reach is answered none for now but not remembered as none: the
 * next ask reads again (#3262). Each read carries its board's generation, so an answer that comes
 * after the board was invalidated is let go, never kept over the new one.
 *
 * ```mermaid
 * flowchart LR
 *   CARD["A card comes near the screen"] --> ASK["request(board, look)"]
 *   ASK -->|"kept address"| SHOW["picture in the card's preview box"]
 *   ASK -->|"at most 4 reads"| READ["app.board.preview.read"] --> CHECK["keptPreview"] --> ADDRESS["blob address, LRU of 120"]
 *   CHECK -->|"none, damaged"| CANVAS["the dotted canvas alone"]
 * ```
 */
import type { BoardPreviewView, PreviewLook } from "@notorious/protocol";
import { base64ToBytes } from "./base64.ts";
import { keptPreview } from "./boardPreview.ts";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";
import { BridgeError, unlessCoreFailed } from "./bridge.ts";

/**
 * How many reads run at once.
 */
export const READS_AT_ONCE = 4;

/**
 * How many picture addresses live at once; past it the least recently used is let go.
 */
export const ADDRESSES_KEPT = 120;

/**
 * An address the page can show a PNG at, made from its bytes as base64 (a Blob address the page
 * owns and lets go with `URL.revokeObjectURL`), or null when the text is not base64.
 */
export function pngAddress(data: string): string | null {
  const bytes = base64ToBytes(data);
  return bytes === null
    ? null
    : URL.createObjectURL(new Blob([bytes.slice().buffer], { type: "image/png" }));
}

/**
 * What the previews need from the page.
 */
export interface CardPreviewPorts {
  /**
   * The core's answer to `app.board.preview.read` for `board` in `look`, as it came; a core that
   * cannot be reached answers by throwing.
   */
  read(board: string, look: PreviewLook): Promise<unknown>;
  /**
   * An address the page can show the picture of `data` (base64) at, or null when it is not base64;
   * and letting one go.
   */
  address(data: string): string | null;
  revoke(url: string): void;
  /**
   * Asks the core to paint the board's picture in the background (`app.board.preview.paint`),
   * called once for a board that has none; its answer is not waited for.
   */
  paint?(board: string): Promise<unknown>;
}

/**
 * The key a picture is kept under: look and board, with a separator no id holds.
 */
function keyOf(board: string, look: PreviewLook): string {
  return `${look}\u0000${board}`;
}

/**
 * The preview pictures of Home's cards.
 */
export class CardPreviews {
  readonly #ports: CardPreviewPorts;
  readonly #addresses = new Map<string, string | null>();
  readonly #flying = new Map<string, Promise<string | null>>();
  readonly #queue: (() => void)[] = [];
  readonly #watchers = new Map<string, Set<() => void>>();
  readonly #asked = new Set<string>();
  readonly #generations = new Map<string, number>();
  readonly #failed = new Set<string>();
  #running = 0;
  #closed = false;

  constructor(ports: CardPreviewPorts) {
    this.#ports = ports;
  }

  /**
   * How many addresses live now.
   */
  get size(): number {
    let live = 0;
    for (const url of this.#addresses.values()) if (url !== null) live++;
    return live;
  }

  /**
   * The address kept for a board, or null when there is none (yet, or it has no picture).
   */
  peek(board: string, look: PreviewLook): string | null {
    const key = keyOf(board, look);
    const url = this.#addresses.get(key);
    if (url === undefined) return null;
    // A look-up is a use: the picture moves to the end of the order.
    this.#addresses.delete(key);
    this.#addresses.set(key, url);
    return url;
  }

  /**
   * Whether the core has answered for the board in `look`, with a picture or with none.
   */
  settled(board: string, look: PreviewLook): boolean {
    const key = keyOf(board, look);
    return this.#addresses.has(key) || this.#failed.has(key);
  }

  /**
   * Asks for a board's picture in `look`: its address, or null when the board has none. A board
   * asked for again while it is read is read once; one already read is answered at once.
   */
  request(board: string, look: PreviewLook): Promise<string | null> {
    if (this.#closed) return Promise.resolve(null);
    const key = keyOf(board, look);
    if (this.#addresses.has(key)) return Promise.resolve(this.peek(board, look));
    const flying = this.#flying.get(key);
    if (flying !== undefined) return flying;
    // A read that failed for the core being out of reach is asked again, not taken as none.
    this.#failed.delete(key);
    const generation = this.#generations.get(key) ?? 0;
    const made: Promise<string | null> = this.#whenFree().then(() =>
      this.#fetch(board, look, key, generation)
    ).finally(() => {
      // Only its own entry: an invalidation may have put a newer read under the same key.
      if (this.#flying.get(key) === made) this.#flying.delete(key);
      this.#running -= 1;
      this.#queue.shift()?.();
    });
    this.#flying.set(key, made);
    return made;
  }

  /**
   * Calls `run` when the picture of `board` is invalidated. Answers the function that stops it.
   */
  watch(board: string, run: () => void): () => void {
    const set = this.#watchers.get(board) ?? new Set<() => void>();
    set.add(run);
    this.#watchers.set(board, set);
    return () => {
      set.delete(run);
      if (set.size === 0) this.#watchers.delete(board);
    };
  }

  /**
   * A board has a new picture (painted in the background): the addresses kept for it, in either
   * look, are let go, a board that had none may be asked for again, and what watches the board is
   * told, so it reads the new picture.
   */
  invalidate(board: string): void {
    if (this.#closed) return;
    for (const look of ["light", "dark"] as const) {
      const key = keyOf(board, look);
      const url = this.#addresses.get(key);
      if (url !== undefined && url !== null) this.#ports.revoke(url);
      this.#addresses.delete(key);
      this.#flying.delete(key);
      this.#failed.delete(key);
      this.#generations.set(key, (this.#generations.get(key) ?? 0) + 1);
    }
    this.#asked.delete(board);
    for (const run of [...(this.#watchers.get(board) ?? [])]) run();
  }

  /**
   * Lets every address go and answers nothing more.
   */
  close(): void {
    this.#closed = true;
    for (const url of this.#addresses.values()) if (url !== null) this.#ports.revoke(url);
    this.#addresses.clear();
    this.#failed.clear();
    // Reads still waiting for a place end with none, so no caller is left waiting.
    for (const next of this.#queue.splice(0)) next();
  }

  /**
   * Takes a place among the running reads, waiting for one to end when they are all taken.
   */
  #whenFree(): Promise<void> {
    if (this.#running < READS_AT_ONCE) {
      this.#running += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.#queue.push(() => {
        this.#running += 1;
        resolve();
      });
    });
  }

  /**
   * Reads a board's picture and keeps its address; null for none, damaged or unreachable.
   */
  async #fetch(
    board: string,
    look: PreviewLook,
    key: string,
    generation: number,
  ): Promise<string | null> {
    if (this.#closed) return null;
    let preview: BoardPreviewView | null = null;
    let unreachable = false;
    try {
      const answer: unknown = await this.#ports.read(board, look);
      if (typeof answer === "object" && answer !== null && !Array.isArray(answer)) {
        preview = keptPreview(Reflect.get(answer, "preview"), look);
      }
    } catch (error) {
      // A core out of reach is no picture; the card shows its dotted canvas.
      ignoreExpected(error, BridgeError, FormatError);
      unreachable = error instanceof BridgeError;
    }
    // A board with no picture is put among those the core paints in the background, once.
    if (preview === null && !this.#asked.has(board)) {
      this.#asked.add(board);
      // A paint the core refuses leaves the card as it is.
      void this.#ports.paint?.(board)?.catch((error) => unlessCoreFailed(error, undefined));
    }
    const url = preview === null ? null : this.#ports.address(preview.data);
    // A closed set, or a board invalidated while this read ran, keeps nothing of an old answer; the
    // board's watchers were told, so they read the new picture.
    if (this.#closed || (this.#generations.get(key) ?? 0) !== generation) {
      if (url !== null) this.#ports.revoke(url);
      return null;
    }
    if (unreachable) {
      this.#failed.add(key);
      return null;
    }
    this.#addresses.set(key, url);
    this.#evict();
    return url;
  }

  /**
   * Lets the least recently used addresses go until `ADDRESSES_KEPT` live.
   */
  #evict(): void {
    for (const [key, url] of this.#addresses) {
      if (this.size <= ADDRESSES_KEPT) return;
      if (url === null) continue;
      this.#addresses.delete(key);
      this.#ports.revoke(url);
    }
  }
}
