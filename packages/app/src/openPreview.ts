/**
 * @module
 * The board's preview picture while the board opens (#160, ADR-0264): read from the core, put
 * where the opening camera shows it, moved with the camera if the person pans or zooms, and faded
 * out over `FADE_MS` once the board's first blocks are on the canvas. The picture's address is
 * made when it is shown and let go when it is gone or the board closes, so a closed board keeps
 * no picture alive. Everything the core sends is checked again here (`keptPreview`).
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Hidden
 *   Hidden --> Showing: show(preview, camera)
 *   Showing --> Showing: moved(camera)
 *   Showing --> Fading: hide(), the blocks are on
 *   Fading --> Hidden: 150 ms, the address let go
 *   Showing --> Hidden: dispose()
 *   Fading --> Hidden: dispose()
 * ```
 */
import type { Camera } from "@notorious/canvas";
import type { BoardPreviewView, PreviewLook } from "@notorious/protocol";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";
import { BridgeError } from "./bridge.ts";
import { FADE_MS, keptPreview, previewPlacement, type PreviewView } from "./boardPreview.ts";

/**
 * What showing the picture needs from the page.
 */
export interface OpenPreviewPorts {
  /**
   * The core's answer to `app.board.preview.read` for `look`, as it came; a core that cannot be
   * reached answers by throwing.
   */
  read(look: PreviewLook): Promise<unknown>;
  /**
   * An address the page can show the picture of `data` (base64) at, or null when it is not
   * base64; and letting one go.
   */
  address(data: string): string | null;
  revoke(url: string): void;
  /**
   * Tells the board screen what to show, or nothing.
   */
  show(view: PreviewView | null): void;
  /**
   * Runs `run` after `ms`; the returned function cancels it.
   */
  later(run: () => void, ms: number): () => void;
}

/**
 * The picture a board shows while it opens.
 */
export class OpenPreview {
  readonly #ports: OpenPreviewPorts;
  #shown: { readonly preview: BoardPreviewView; readonly url: string } | null = null;
  #fading = false;
  #cancel: (() => void) | null = null;

  constructor(ports: OpenPreviewPorts) {
    this.#ports = ports;
  }

  /**
   * The preview the core kept in `look`, checked, or null: none kept, damaged, or the core out of
   * reach.
   */
  async read(look: PreviewLook): Promise<BoardPreviewView | null> {
    try {
      const answer: unknown = await this.#ports.read(look);
      if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return null;
      return keptPreview(Reflect.get(answer, "preview"), look);
    } catch (error) {
      // The core out of reach: no preview.
      ignoreExpected(error, BridgeError, FormatError);
      return null;
    }
  }

  /**
   * Shows `preview` where `camera` puts it. Nothing is shown for a placement off the screen's
   * scale (not finite, or under a pixel) or a picture that is not base64.
   */
  show(preview: BoardPreviewView, camera: Camera): boolean {
    this.dispose();
    const placement = previewPlacement(preview.area, camera);
    if (placement === null) return false;
    const url = this.#ports.address(preview.data);
    if (url === null) return false;
    this.#shown = { preview, url };
    this.#ports.show({ url, placement, fading: false });
    return true;
  }

  /**
   * The camera moved while the picture shows: the picture moves with it.
   */
  moved(camera: Camera): void {
    const shown = this.#shown;
    if (shown === null || this.#fading) return;
    const placement = previewPlacement(shown.preview.area, camera);
    if (placement === null) return;
    this.#ports.show({ url: shown.url, placement, fading: false });
  }

  /**
   * The board's blocks are on the canvas: the picture fades out and is let go.
   */
  hide(camera: Camera): void {
    const shown = this.#shown;
    if (shown === null || this.#fading) return;
    this.#fading = true;
    const placement = previewPlacement(shown.preview.area, camera);
    if (placement !== null) this.#ports.show({ url: shown.url, placement, fading: true });
    this.#cancel = this.#ports.later(() => this.dispose(), FADE_MS);
  }

  /**
   * Whether a picture shows or is fading.
   */
  get showing(): boolean {
    return this.#shown !== null;
  }

  /**
   * Takes the picture away at once and lets its address go.
   */
  dispose(): void {
    this.#cancel?.();
    this.#cancel = null;
    const shown = this.#shown;
    this.#shown = null;
    this.#fading = false;
    if (shown === null) return;
    this.#ports.show(null);
    this.#ports.revoke(shown.url);
  }
}
