/// <reference lib="dom" />
/**
 * @module
 * The vault a story's board link cards point into, in memory (ADR-0072): its tree, what was
 * deleted and can come back, and each board's tiles, standing in for the core's vault topic.
 * The scene's link cards read their boards through the app's own `LinkDirectory`, as the board
 * controller does; the vault commands the link actions run (`vault.board.create`,
 * `vault.entry.rename`, `vault.entry.restore`) are answered here with the tree after them, and a
 * play changes a linked board while its card is on screen (renamed, moved, deleted, restored)
 * through `change`, which draws the cards again as a vault event would.
 */
import type { BoardScene, SceneBlock } from "@notorious/canvas";
import {
  EMPTY_LINK_VAULT,
  LinkDirectory,
  type LinkVault,
} from "../../packages/app/src/boardLinks.ts";
import type { Removal, TreeChange, TreeEntry } from "../../packages/app/src/types.ts";
import { PictureDirectory, PictureRefresh } from "../../packages/app/src/boardPictures.ts";
import { decodePicture, releasePicture } from "../../packages/app/src/pictureDecode.ts";
import { fixturePicture } from "./pictureFixtures.ts";
import type { ImageAsset } from "@notorious/model/blocks";
import { TagDirectory } from "../../packages/app/src/tagLook.ts";
import { DiagramDirectory, drawingsFor } from "../../packages/app/src/boardDiagrams.ts";
import type { DiagramDrawings } from "../../packages/app/src/diagramDrawings.ts";
import { decodeDiagram, releaseDiagram } from "../../packages/app/src/diagramDecode.ts";
import { PAGE_DIAGRAM_RENDERER } from "../../packages/app/src/diagramRenderer.ts";
import { pageTheme } from "../../packages/app/src/screenTheme.ts";
import { HELD_DRAWING } from "./mermaidFixtures.ts";

/**
 * The page's real renderer, except that a source carrying `HELD_DRAWING` is never answered, so a
 * story can hold one diagram in its first draw to show its skeleton.
 */
const STORY_DIAGRAM_RENDERER: typeof PAGE_DIAGRAM_RENDERER = {
  language: PAGE_DIAGRAM_RENDERER.language,
  draw: (request) =>
    request.source.includes(HELD_DRAWING)
      ? new Promise<never>(() => {})
      : PAGE_DIAGRAM_RENDERER.draw(request),
};

/**
 * A story's vault: the document id of the board shown, and the vault around it.
 */
export interface HarnessLinks {
  readonly board: string;
  readonly vault: LinkVault;
  /**
   * Boards of the vault's tree that start in Recently deleted, by document id.
   */
  readonly deleted?: readonly string[];
}

/**
 * A change a play makes to a linked board while its card is on screen: a new name, another
 * project (null for none), or deleted into Recently deleted, or restored from it.
 */
export interface LinkedBoardChange {
  readonly document: string;
  readonly name?: string;
  readonly project?: string | null;
  readonly deleted?: boolean;
}

/**
 * A board document id the fake vault makes: 26 characters of the vault's alphabet.
 */
export function fakeDocumentId(index: number): string {
  return `01HARNESS${String(Math.max(0, Math.floor(index))).padStart(17, "0")}`;
}

/**
 * The fake vault behind a story's link cards.
 */
export class FakeVault {
  readonly #board: string;
  readonly #directory: LinkDirectory;
  /**
   * The pictures the board's images show, drawn on the spot (pictureFixtures.ts) and decoded as
   * the board controller decodes them.
   */
  readonly #pictures = new PictureDirectory({
    load: fixturePicture,
    decode: decodePicture,
    release: releasePicture,
    changed: (asset) => this.#repictured.note(asset),
  });
  readonly #repictured = new PictureRefresh(this.#pictures, () => this.#scene);
  /**
   * The drawings the board's Mermaid diagrams show (#1263), made by the page's real renderer and
   * decoded as the board controller decodes them.
   */
  readonly #diagrams = new DiagramDirectory({
    renderer: STORY_DIAGRAM_RENDERER,
    decode: decodeDiagram,
    release: releaseDiagram,
    theme: pageTheme,
    changed: (source) => this.#rediagrammed.note(source),
    pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
  });
  readonly #rediagrammed = new PictureRefresh(this.#diagrams, () => this.#scene);
  /**
   * The drawings a Mermaid diagram's editor asks for (#1412), from the same directory.
   */
  readonly diagramDrawings: DiagramDrawings = drawingsFor(this.#diagrams, pageTheme);
  #vault: LinkVault;
  #scene: BoardScene | null = null;
  #made = 0;
  /**
   * The tree entries each removal took, by removal id, to put back on restore.
   */
  readonly #kept = new Map<string, TreeEntry>();

  constructor(links: HarnessLinks | undefined) {
    this.#board = links?.board ?? "";
    this.#vault = links?.vault ?? EMPTY_LINK_VAULT;
    this.#directory = new LinkDirectory(this.#board);
    this.#directory.setVault(this.#vault);
    for (const document of links?.deleted ?? []) this.#delete(document);
  }

  /**
   * The document id of the board shown.
   */
  get board(): string {
    return this.#board;
  }

  /**
   * The vault as it is now.
   */
  get vault(): LinkVault {
    return this.#vault;
  }

  /**
   * The scene whose cards are drawn again when the vault changes.
   */
  attach(scene: BoardScene | null): void {
    this.#scene = scene;
  }

  /**
   * The board's tags, which the blocks are drawn with as chips (#231), as the controller keeps them.
   */
  readonly tags = new TagDirectory();

  /**
   * The blocks with each link card's look, each image's picture and each tagged block's chips on
   * it, as the controller decorates a patch.
   */
  decorate<Block extends SceneBlock>(
    blocks: readonly Block[],
  ): readonly Block[] {
    return this.tags.decorate(
      this.#diagrams.decorate(this.#pictures.decorate(this.#directory.decorate(blocks))),
    );
  }

  /**
   * Shows a picture from bytes at hand, as the board controller does for pictures just chosen.
   */
  prime(image: ImageAsset, bytes: Uint8Array): void {
    this.#pictures.prime(image, bytes);
  }

  /**
   * The removal a deleted board comes back from, or null.
   */
  removalOf(document: string | undefined): string | null {
    return this.#directory.removalOf(document);
  }

  /**
   * Takes the vault as it now is, drawing again the cards whose board shows differently.
   */
  set(vault: LinkVault): void {
    this.#vault = vault;
    if (!this.#directory.setVault(vault)) return;
    const scene = this.#scene;
    if (scene !== null) {
      scene.refreshBlocks(this.#directory.relinked(scene.blocks()));
    }
  }

  /**
   * Makes a play's change to a linked board.
   */
  change(change: LinkedBoardChange): void {
    if (change.deleted === true) return this.#delete(change.document);
    if (change.deleted === false) return this.#restoreDocument(change.document);
    const project = change.project === undefined
      ? undefined
      : change.project === null
      ? null
      : this.#vault.entries.find((entry) =>
        entry.kind === "project" && entry.name === change.project
      )
        ?.id ?? null;
    this.set({
      ...this.#vault,
      entries: this.#vault.entries.map((entry) =>
        entry.documentId !== change.document ? entry : {
          ...entry,
          ...(change.name === undefined ? {} : { name: change.name }),
          ...(project === undefined ? {} : { parent: project }),
        }
      ),
    });
  }

  /**
   * Answers a vault command the link actions run, with the tree after it, or null for one the
   * fake vault refuses.
   */
  command(
    command: string,
    input: Readonly<Record<string, unknown>>,
  ): TreeChange | null {
    if (command === "vault.board.create") return this.#create(input);
    if (command === "vault.entry.rename") return this.#rename(input);
    if (command === "vault.entry.restore") return this.#restore(input);
    return null;
  }

  #answer(created: string | null): TreeChange {
    return { entries: [...this.#vault.entries], created, board: null };
  }

  #create(input: Readonly<Record<string, unknown>>): TreeChange | null {
    const name = input["name"];
    const parent = input["parent"];
    if (typeof name !== "string" || name.trim() === "") return null;
    // A board needs a parent project (ADR-0186); the fake refuses as the core does.
    if (typeof parent !== "string") return null;
    this.#made++;
    const entry: TreeEntry = {
      id: `entry-made-${this.#made}`,
      kind: "board",
      name,
      parent,
      index: this.#vault.entries.length,
      documentId: fakeDocumentId(this.#made),
    };
    this.set({ ...this.#vault, entries: [...this.#vault.entries, entry] });
    return this.#answer(entry.id);
  }

  #rename(input: Readonly<Record<string, unknown>>): TreeChange | null {
    const id = input["entry"];
    const name = input["name"];
    if (
      typeof name !== "string" ||
      !this.#vault.entries.some((entry) => entry.id === id)
    ) {
      return null;
    }
    this.set({
      ...this.#vault,
      entries: this.#vault.entries.map((entry) => entry.id === id ? { ...entry, name } : entry),
    });
    return this.#answer(null);
  }

  #restore(input: Readonly<Record<string, unknown>>): TreeChange | null {
    const removal = input["removal"];
    const entry = typeof removal === "string" ? this.#kept.get(removal) : undefined;
    if (entry === undefined || typeof removal !== "string") return null;
    this.#kept.delete(removal);
    this.set({
      ...this.#vault,
      entries: [...this.#vault.entries, entry],
      removed: (this.#vault.removed ?? []).filter((item) => item.id !== removal),
    });
    return this.#answer(null);
  }

  #delete(document: string): void {
    const entry = this.#vault.entries.find((item) => item.documentId === document);
    if (entry === undefined) return;
    const id = `00000000-0000-4000-8000-${String(this.#kept.size + 1).padStart(12, "0")}`;
    this.#kept.set(id, entry);
    const removal: Removal = {
      id,
      removedAt: new Date(0).toISOString(),
      kind: "board",
      name: entry.name,
      parent: entry.parent,
      boards: 1,
      documents: [document],
    };
    this.set({
      ...this.#vault,
      entries: this.#vault.entries.filter((item) => item !== entry),
      removed: [removal, ...(this.#vault.removed ?? [])],
    });
  }

  #restoreDocument(document: string): void {
    const removal = this.#directory.removalOf(document);
    if (removal !== null) this.#restore({ removal });
  }
}
