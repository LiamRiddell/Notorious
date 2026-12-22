/**
 * @module
 * The pointer checks of one command, in one place (ADR-0404 §2, ADR-0486, #1985). A write that
 * points a block at an asset (a content document, a picture, a row's file) is held to
 * `pointerVerdict` whatever sent it: the core vouched for the asset in this run, a block of the
 * same kind on the board already points at it, or a person's own undo puts back what was there.
 * The board's pointers are read once a command and only when no grant answers.
 *
 * A picture or a row's file names its asset as `<id>.<extension>`; the id is what points at the
 * registry (`registryIdOf`). A name of the older form, a blob a board made before the registry
 * kept, names no asset and is not held to the gate: it reads a blob or nothing.
 *
 * ```mermaid
 * flowchart LR
 *   WRITE["a write: point, picture, add, tableEdit"] --> NAME{"names a registry asset?"}
 *   NAME -->|"no, a legacy blob"| SKIP["not a pointer"]
 *   NAME -->|"yes"| VERDICT["pointerVerdict"]
 *   VERDICT --> ANSWER["allowed, or the same words whether or not the asset exists"]
 * ```
 */
import { acceptedContent, registryIdOf } from "@notorious/model";
import type { TableData, TableEdit } from "@notorious/protocol";
import {
  pointersByAsset,
  pointerVerdict,
  type PointerWriter,
  type PointingBlock,
} from "./pointerGate.ts";

/**
 * The content types a picture may be, as the registry sniffs them.
 */
export const PICTURE_TYPES: readonly string[] = Object.freeze([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/svg+xml",
]);

/**
 * What a command's pointer checks read: the board's blocks, the writer, and whether the command is
 * an undo or a redo.
 */
export class PointerChecks {
  readonly #blocks: () => Iterable<PointingBlock>;
  readonly #writer: PointerWriter & { readonly kind: "person" | "agent" };
  readonly #restoring: boolean;
  readonly #refuse: (message: string, at: number) => never;
  #pointers: Map<string, Set<string>> | null = null;

  /**
   * `refuse` throws the refusal of the `at`-th edit with `message`.
   */
  constructor(
    blocks: () => Iterable<PointingBlock>,
    writer: PointerWriter & { readonly kind: "person" | "agent" },
    restoring: boolean,
    refuse: (message: string, at: number) => never,
  ) {
    this.#blocks = blocks;
    this.#writer = writer;
    this.#restoring = restoring;
    this.#refuse = refuse;
  }

  /**
   * Refuses a content pointer a block of `kind` may not be given, the `at`-th edit's; taking a
   * pointer away (null) or leaving it out is never refused.
   */
  content(kind: string, content: { readonly asset: string } | null | undefined, at: number): void {
    if (content === null || content === undefined) return;
    this.#check(kind, acceptedContent(kind), content.asset, at);
  }

  /**
   * Refuses a picture or a row's file named `names` that a block of `kind` may not be pointed at,
   * the `at`-th edit's: the registry ids they hold are checked against the content `types`
   * the kind takes, a legacy blob name is skipped.
   */
  named(
    kind: string | undefined,
    names: readonly string[],
    types: readonly string[],
    at: number,
  ): void {
    for (const name of names) {
      const id = registryIdOf(name);
      if (id !== null) this.#check(kind ?? "", types, id, at);
    }
  }

  /**
   * Throws when `pointerVerdict` refuses a block of `kind` pointing at `asset`.
   */
  #check(kind: string, accepted: readonly string[], asset: string, at: number): void {
    const verdict = pointerVerdict({
      kind,
      accepted,
      asset,
      writer: { ...this.#writer, restoring: this.#restoring },
      pointedBy: (named) => {
        this.#pointers ??= pointersByAsset(this.#blocks());
        return this.#pointers.get(named) ?? new Set();
      },
    });
    if (!verdict.allowed) this.#refuse(verdict.message, at);
  }
}

/**
 * The names of the files of a table edit that writes some: a row added with its files, and a row's
 * files set whole.
 */
export function editFileNames(edit: TableEdit): string[] {
  const files = edit.change === "row" || edit.change === "files" ? edit.files : undefined;
  return (files ?? []).map((file) => file.asset);
}

/**
 * The names of every file the rows of a table written whole hold.
 */
export function tableFileNames(table: TableData | undefined): string[] {
  return (table?.rows ?? []).flatMap((row) => (row.files ?? []).map((file) => file.asset));
}
