/**
 * @module
 * The part of the templates plugin each open board keeps (#228, ADR-0380): it opens Save as
 * template on blocks of the board, named from the first one, opens the vault's templates, and
 * places a copy of one in the middle of the view, or where it is dropped, its fragment read from
 * the vault and pasted as a copy is. The board controller did this before the plugin was its own
 * package.
 *
 * ```mermaid
 * flowchart LR
 *   SAVE["app.save_template.open"] --> PART["TemplatesBoardPart"]
 *   OPEN["app.templates.open"] --> PART
 *   PLACE["app.template.place"] --> PART
 *   PART -->|"update"| SHOWN["SHOWN_TEMPLATES: the dialogs"]
 *   PART -->|"request: vault.template.read"| CORE["The core"]
 *   PART -->|"paste"| BOARD["The board: a copy, selected and shown"]
 * ```
 */
import { failure } from "@notorious/app/plugin";
import type { BoardPart, BoardPartHost } from "@notorious/app/plugin";
import { TEMPLATE_FRAGMENT_ANSWER } from "@notorious/protocol";
import { suggestedTemplateName } from "./templateNames.ts";
import { SHOWN_TEMPLATES, type ShownTemplatesStore } from "./templateShown.ts";

/**
 * What Save as template says with nothing selected (#228).
 */
export const SELECT_TO_SAVE_TEMPLATE = "Select items to save as a template";

/**
 * What placing a template says when its blocks could not be read (#228).
 */
export const TEMPLATE_UNREAD = "That template could not be read";

/**
 * One open board's templates: the dialogs it opens and the copies it places.
 */
export class TemplatesBoardPart implements BoardPart {
  readonly #host: BoardPartHost;
  readonly #shown: ShownTemplatesStore;

  /**
   * A part acting through `host`, its dialogs kept in `shown`.
   */
  constructor(host: BoardPartHost, shown: ShownTemplatesStore = SHOWN_TEMPLATES) {
    this.#host = host;
    this.#shown = shown;
  }

  /**
   * Opens the Save as template dialog on `blocks`, or on the selection for null (#228), its name
   * filled in from the frame or the first block. With nothing to save, it says so and opens
   * nothing.
   */
  save(blocks: readonly string[] | null): void {
    const saved = blocks ?? this.#host.selection();
    if (saved.length === 0) return this.#host.say(failure(SELECT_TO_SAVE_TEMPLATE));
    const first = this.#host.blockText?.(saved[0] ?? "");
    this.#shown.update(this, this.#host, {
      save: { blocks: [...saved], name: suggestedTemplateName(first) },
    });
  }

  /**
   * Opens the vault's templates over the board (#228).
   */
  openList(): void {
    this.#shown.update(this, this.#host, { list: true });
  }

  /**
   * Places a copy of template `template` (#228): its fragment read from the vault, then pasted as a
   * copy is, selected and shown, in the middle of the view, or with its top start at the board
   * point `at` when one is given, as a drop puts it (#3431). A template the vault no longer holds,
   * or one a newer Notorious saved, is said and nothing changes.
   */
  async place(template: string, at?: { readonly x: number; readonly y: number }): Promise<void> {
    const host = this.#host;
    if (host.request === undefined || host.paste === undefined) {
      return host.say(failure(TEMPLATE_UNREAD));
    }
    let fragment: unknown;
    try {
      const read = await host.request(
        "vault.template.read",
        { template },
        TEMPLATE_FRAGMENT_ANSWER,
      );
      fragment = JSON.parse(read.fragment);
    } catch (error) {
      host.say(failure(error instanceof Error ? error.message : TEMPLATE_UNREAD));
      return;
    }
    await host.paste(fragment, at);
  }

  /**
   * The board is closing: its dialogs close with it.
   */
  close(): void {
    this.#shown.clear(this);
  }
}

/**
 * Makes the part for one open board.
 */
export function templatesBoardPart(host: BoardPartHost): BoardPart {
  return new TemplatesBoardPart(host);
}
