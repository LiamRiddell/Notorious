/**
 * @module
 * What the board shown knows of the boards its board link cards point at (ADR-0072): the page
 * resolves each card's target against the vault tree, Recently deleted and the device's board
 * summaries, as `board.block.read` does in the core, and hands the scene one look per target
 * (`SceneLink`). The looks are kept by target and keep their identity while nothing about their
 * board changes, so a vault change that touches no linked board draws no card again, and one
 * that renames, moves, deletes or restores a linked board draws again only the cards pointing at
 * it.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["App store: entries, removed, summaries"] -->|"setVault"| DIRECTORY["LinkDirectory"]
 *   PATCH["Board patch or snapshot"] -->|"decorate"| DIRECTORY
 *   DIRECTORY -->|"block.link"| SCENE["Scene and card layer"]
 *   DIRECTORY -->|"relinked: the cards whose look changed"| SCENE
 * ```
 */
import { layoutPreview, plainName, type SceneBlock, type SceneLink } from "@notorious/canvas";
import { blockDefinition, resolveLink, vaultBoardsOf } from "@notorious/model/blocks";
import type { BoardSummary, Removal, TreeEntry } from "./types.ts";
import { STATE_WORDS } from "./blocks/boardLink/rows.ts";
import { translate } from "./language.ts";

/**
 * The parts of the open vault a card's look is read from.
 */
export interface LinkVault {
  /**
   * The only boards the reader may see, by document id, when it is limited to some of them
   * (an agent's picture, ADR-0072 addendum); a card pointing at any other reads hidden. Left out,
   * every board is shown, as for the person.
   */
  readonly visible?: ReadonlySet<string> | undefined;
  readonly entries: readonly TreeEntry[];
  readonly removed?: readonly Removal[] | undefined;
  readonly summaries?: Readonly<Record<string, BoardSummary>> | undefined;
}

/**
 * A vault with nothing in it: every card reads as not found.
 */
export const EMPTY_LINK_VAULT: LinkVault = Object.freeze({ entries: [] });

/**
 * Where a deleted board can come back from: its removal, and its name when the removal was the
 * board itself.
 */
interface DeletedBoard {
  readonly removal: string;
  readonly name: string;
}

/**
 * The vault read once per change: the boards by document id, with their entries, and the
 * deleted boards by document id.
 */
interface ReadVault {
  readonly boards: ReadonlyMap<string, TreeEntry>;
  readonly projects: ReadonlyMap<string, string>;
  readonly deleted: ReadonlyMap<string, DeletedBoard>;
  readonly summaries: Readonly<Record<string, BoardSummary>>;
  readonly visible: ReadonlySet<string> | null;
}

/**
 * Reads the vault into the maps a look is made from. Maps, so an id such as `__proto__` is an
 * ordinary key.
 */
function readVault(vault: LinkVault): ReadVault {
  const boards = new Map<string, TreeEntry>();
  const projects = new Map<string, string>();
  for (const entry of vault.entries) {
    if (entry.kind === "project") projects.set(entry.id, entry.name);
    else if (entry.documentId !== null) boards.set(entry.documentId, entry);
  }
  const deleted = new Map<string, DeletedBoard>();
  for (const removal of vault.removed ?? []) {
    for (const document of removal.documents ?? []) {
      // The newest removal comes first; a board removed twice comes back from the newest.
      if (deleted.has(document)) continue;
      deleted.set(document, {
        removal: removal.id,
        name: removal.kind === "board" ? removal.name : "",
      });
    }
  }
  return {
    boards,
    projects,
    deleted,
    summaries: vault.summaries ?? {},
    visible: vault.visible ?? null,
  };
}

/**
 * Whether two looks show the same: the same state, name, project and preview.
 */
export function sameLook(one: SceneLink, other: SceneLink): boolean {
  return one.state === other.state && one.caption === other.caption && one.name === other.name &&
    one.project === other.project &&
    (one.preview?.key ?? null) === (other.preview?.key ?? null);
}

/**
 * The summary held for a board, read only from the record's own fields.
 */
function summaryOf(vault: ReadVault, document: string): BoardSummary | undefined {
  return Object.hasOwn(vault.summaries, document) ? vault.summaries[document] : undefined;
}

/**
 * The words the canvas draws for a card's state, or for a board with no name, in the language
 * shown; "" for a board with a name (ADR-0310).
 */
export function captionOf(state: SceneLink["state"], name: string): string {
  if (state === "ok") return name === "" ? translate("boardLink.unnamed") : "";
  return translate(STATE_WORDS[state]);
}

/**
 * The look of a card whose board the reader may not see: it says so, and shows no name, no
 * project and no preview of the board (ADR-0072 addendum).
 */
export function hiddenLook(): SceneLink {
  return Object.freeze({
    state: "hidden",
    name: "",
    caption: translate(STATE_WORDS.hidden),
    project: null,
    preview: null,
  });
}

/**
 * Whether the reader, who may see only the boards of `visible` (null: every board), may not see
 * `target`. The board shown is always seen, and a card with no target points at nothing to hide.
 */
function hiddenFrom(
  visible: ReadonlySet<string> | null,
  target: string | undefined,
  shown: string | null,
): boolean {
  if (visible === null || target === undefined || target === shown) return false;
  return !visible.has(target);
}

/**
 * The cards among `blocks` that point at a board outside `visible`, each with the hidden look in
 * place of the one it carries, and every other block as it is. This is how a picture painted for
 * an agent limited to some boards leaves the names of the others out.
 */
export function hideLinks<Block extends SceneBlock>(
  blocks: readonly Block[],
  visible: ReadonlySet<string> | null,
  shown: string | null,
): readonly Block[] {
  if (visible === null) return blocks;
  return blocks.map((block) => {
    if (!linksToBoard(block)) return block;
    return hiddenFrom(visible, block.target, shown) ? { ...block, link: hiddenLook() } : block;
  });
}

/**
 * The look of `target` on the board with document `shown`, from the read vault.
 */
function lookOf(
  target: string | undefined,
  shown: string | null,
  vault: ReadVault,
): SceneLink {
  if (hiddenFrom(vault.visible, target, shown)) return hiddenLook();
  // The target's board in the tree and in Recently deleted, as resolveLink reads a vault.
  const entry = target === undefined ? undefined : vault.boards.get(target);
  const gone = target === undefined ? undefined : vault.deleted.get(target);
  const listed = [
    ...(entry === undefined || target === undefined
      ? []
      : [{ id: target, name: entry.name, project: null, deleted: false }]),
    ...(gone === undefined || target === undefined
      ? []
      : [{ id: target, name: gone.name, project: null, deleted: true }]),
  ];
  const { targetState } = resolveLink(target, shown, vaultBoardsOf(listed));
  // The project is shown only when it is not the board shown's.
  const shownEntry = shown === null ? undefined : vault.boards.get(shown);
  const projectId = entry?.parent ?? null;
  const project = projectId === null || projectId === (shownEntry?.parent ?? null)
    ? null
    : vault.projects.get(projectId) ?? null;
  const name = targetState === "deleted" ? gone?.name ?? "" : entry?.name ?? "";
  // The preview from the device's summary of the board, for a board that is there or deleted.
  const tiles = target === undefined ? undefined : summaryOf(vault, target)?.tiles;
  const preview = target === undefined || tiles === undefined ? null : layoutPreview(target, tiles);
  return Object.freeze({
    state: targetState,
    name: plainName(name),
    caption: captionOf(targetState, plainName(name)),
    project: project === null ? null : plainName(project) || null,
    preview: targetState === "ok" || targetState === "deleted" ? preview : null,
  });
}

/**
 * Whether a block's kind points at another board, by its definition, never its name.
 */
export function linksToBoard(block: SceneBlock): boolean {
  return blockDefinition(block.kind)?.fields.target === true;
}

/**
 * The looks of the board shown's link cards, by target.
 */
export class LinkDirectory {
  readonly #shown: string;
  #vault: ReadVault = readVault(EMPTY_LINK_VAULT);
  #source: LinkVault | null = null;
  readonly #looks = new Map<string, SceneLink>();

  /**
   * A directory for the board with document id `shown`, which a card linking to it reads as
   * `self`.
   */
  constructor(shown: string) {
    this.#shown = shown;
  }

  /**
   * The look of `target` now, the same object while its board shows the same.
   */
  look(target: string | undefined): SceneLink {
    const key = target ?? "";
    const known = this.#looks.get(key);
    if (known !== undefined) return known;
    const look = lookOf(target, this.#shown, this.#vault);
    this.#looks.set(key, look);
    return look;
  }

  /**
   * The blocks with each link card's look on it; every other block, and the list itself when
   * it holds no link card, as it is.
   */
  decorate<Block extends SceneBlock>(blocks: readonly Block[]): readonly Block[] {
    if (!blocks.some(linksToBoard)) return blocks;
    return blocks.map((block) =>
      linksToBoard(block) ? { ...block, link: this.look(block.target) } : block
    );
  }

  /**
   * Takes the vault as it is now and answers whether any look known so far changed. The same
   * vault parts as last time change nothing.
   */
  setVault(vault: LinkVault): boolean {
    const source = this.#source;
    if (
      source !== null && source.entries === vault.entries && source.removed === vault.removed &&
      source.summaries === vault.summaries
    ) {
      return false;
    }
    this.#source = vault;
    this.#vault = readVault(vault);
    let changed = false;
    for (const [key, look] of this.#looks) {
      const next = lookOf(key === "" ? undefined : key, this.#shown, this.#vault);
      if (sameLook(look, next)) continue;
      this.#looks.set(key, next);
      changed = true;
    }
    return changed;
  }

  /**
   * The link cards among `blocks` whose look is no longer the one they carry, each with its look
   * now.
   */
  relinked(blocks: readonly SceneBlock[]): SceneBlock[] {
    return blocks.flatMap((block) => {
      if (!linksToBoard(block)) return [];
      const look = this.look(block.target);
      return look === block.link ? [] : [{ ...block, link: look }];
    });
  }

  /**
   * The removal a deleted target comes back from, or null when it is not in Recently deleted.
   */
  removalOf(target: string | undefined): string | null {
    return target === undefined ? null : this.#vault.deleted.get(target)?.removal ?? null;
  }

  /**
   * The tree entry of a target the vault holds, or undefined.
   */
  entryOf(target: string | undefined): TreeEntry | undefined {
    return target === undefined ? undefined : this.#vault.boards.get(target);
  }
}
