/**
 * @module
 * What a style item's popover may do on one board (#202, #214): show a style on this screen
 * ahead of the core, through the scene and nothing else; set one, as one `board.block.style`
 * through the same `runBoardAction` every toolbar control and menu row runs through, so it is one
 * change and one undo step; and keep the custom colors set, newest first, in the person's My
 * colors (#219) when the board has them, or for this board alone when it has none (a test). A line's style (#62) is shown and set the same way on connectors, as one
 * `board.connector.style`. The app's board controller and the Storybook harness each make one.
 *
 * ```mermaid
 * flowchart LR
 *   POPOVER["A style popover"] -->|"previewStyle"| SCENE["scene.previewStyle: this screen"]
 *   POPOVER -->|"restyle"| RUN["runAction: board.block.style"]
 *   RUN --> RECENT["A custom color joins Recent"]
 * ```
 */
import {
  checkConnectorStylePatch,
  ConnectorStyleError,
  type ConnectorStylePatch,
  readPatch,
  type StylePatch,
} from "@notorious/model/blocks";
import { ignoreExpected } from "@notorious/validation/errors";
import { isCustomColor, rememberColor } from "@notorious/ui";
import type { ActionTarget, SceneBlock, TagCommand } from "./blocks/shared/contract.ts";
import type { StylePorts } from "./stylePanel.tsx";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * The person's My colors (#219), kept by the core for every board: the colors now (the same
 * list until it changes), adding one first, taking one out, and hearing them change.
 */
export interface PalettePort {
  colors(): readonly string[];
  keep(color: string): void;
  forget(color: string): void;
  subscribe(listener: () => void): () => void;
}

/**
 * The vault's brand colors (#221), kept in its tree for every board of the vault: the colors now
 * in their order (the same list until it changes), adding one last, renaming and removing one,
 * and hearing them change. A block stores the hex it is given, so none of these changes a block.
 */
export interface BrandPort {
  colors(): readonly { readonly id: string; readonly name: string; readonly hex: string }[];
  add(name: string, hex: string): void;
  rename(id: string, name: string): void;
  remove(id: string): void;
  subscribe(listener: () => void): () => void;
}

/**
 * The person's last style for each kind on this board (#200): what a style set teaches it.
 */
export interface StyleMemory {
  rememberBlocks(kinds: Iterable<string>, patch: Readonly<Record<string, unknown>>): void;
  rememberLine(patch: Readonly<Record<string, unknown>>): void;
}
import type { Tag } from "@notorious/protocol";

/**
 * What the board's styles reach: the scene's preview and the board's actions.
 */
export interface StyleHost {
  previewStyle(ids: readonly string[], patch: StylePatch | null): void;
  runAction(target: ActionTarget): void;
  /**
   * Whether a block is still on the board; every block is when left out.
   */
  onBoard?(id: string): boolean;
  /**
   * A block as the board shows it now, read when a panel opens (#217); none when left out.
   */
  block?(id: string): SceneBlock | undefined;
  /**
   * Shows a line style on connectors ahead of the core (#62); null takes it back.
   */
  previewLines?(ids: readonly string[], patch: ConnectorStylePatch | null): void;
  /**
   * Whether a connector is still on the board; every connector is when left out.
   */
  lineOnBoard?(id: string): boolean;
  /**
   * The person's My colors; this board keeps its own custom colors when left out.
   */
  readonly palette?: PalettePort;
  /**
   * The vault's brand colors; the popovers show none, and "+ Add colors" opens the picker for
   * All colors, when left out.
   */
  readonly brand?: BrandPort;
  /**
   * The person's last style per kind on this board (#200); nothing is remembered when left out.
   */
  readonly memory?: StyleMemory;
  /**
   * The board's tags, in name order (#231); none when left out.
   */
  tags?(): readonly Tag[];
}

/**
 * A line style patch read, or null for one that is not (a color no line takes).
 */
function readLinePatch(patch: Readonly<Record<string, unknown>>): ConnectorStylePatch | null {
  try {
    return checkConnectorStylePatch(patch);
  } catch (error) {
    // The check refuses a patch no line takes with a ConnectorStyleError.
    ignoreExpected(error, ConnectorStyleError);
    return null;
  }
}

/**
 * One board's style ports.
 */
export class BoardStyles implements StylePorts {
  readonly #host: StyleHost;
  #recent: readonly string[] = [];
  readonly #listeners = new Set<() => void>();

  constructor(host: StyleHost) {
    this.#host = host;
  }

  /**
   * Shows `patch` on `ids` on this screen alone, read as a patch first; null takes it back.
   */
  previewStyle(ids: readonly string[], patch: Readonly<Record<string, unknown>> | null): void {
    this.#host.previewStyle(ids, patch === null ? null : readPatch(patch));
  }

  /**
   * Sets `patch` on `ids` still on the board as one `board.block.style`, keeping each custom
   * color it sets in Recent; nothing when none is. The scene keeps any preview until the board's
   * answer replaces it, or a refusal ends it.
   */
  restyle(ids: readonly string[], patch: Readonly<Record<string, unknown>>): void {
    // A block someone removed while the choice was being made is skipped; the rest are set (#59).
    const host = this.#host;
    const live = host.onBoard === undefined ? ids : ids.filter((id) => host.onBoard?.(id));
    if (live.length === 0) return;
    this.#keepColors(patch);
    // The fields set become the person's last style for each kind they reached (#200).
    host.memory?.rememberBlocks(live.flatMap((id) => host.block?.(id)?.kind ?? []), patch);
    host.runAction({ command: "board.block.style", input: { ids: live, patch } });
  }

  /**
   * Shows a line style on connectors `ids` on this screen alone (#62); null, or a patch that is
   * no line style, takes it back.
   */
  previewLines(ids: readonly string[], patch: Readonly<Record<string, unknown>> | null): void {
    this.#host.previewLines?.(ids, patch === null ? null : readLinePatch(patch));
  }

  /**
   * Sets a line style on connectors `ids` still on the board as one `board.connector.style`,
   * keeping each custom color it sets in Recent; nothing when none is.
   */
  restyleLines(ids: readonly string[], patch: Readonly<Record<string, unknown>>): void {
    const host = this.#host;
    const live = host.lineOnBoard === undefined ? ids : ids.filter((id) => host.lineOnBoard?.(id));
    if (live.length === 0) return;
    this.#keepColors(patch);
    host.memory?.rememberLine(patch);
    host.runAction({ command: "board.connector.style", input: { ids: live, patch } });
  }

  /**
   * Keeps a custom color chosen for a run of text (#211), first: in My colors, or this board's
   * own list. Anything that is no custom color is left out.
   */
  keepColor(color: string): void {
    this.#keepColors({ color });
  }

  /**
   * Keeps each custom color a patch sets, first: in My colors, or this board's own list.
   */
  #keepColors(patch: Readonly<Record<string, unknown>>): void {
    for (const value of Object.values(patch)) {
      if (!isCustomColor(value)) continue;
      const palette = this.#host.palette;
      if (palette !== undefined) palette.keep(value);
      else this.#recent = rememberColor(this.#recent, value);
    }
    if (this.#host.palette === undefined) this.#tell();
  }

  /**
   * Tells whoever listens that this board's own list changed.
   */
  #tell(): void {
    for (const listener of this.#listeners) listener();
  }

  /**
   * The person's My colors, newest first, or this board's own custom colors without them.
   */
  /**
   * The blocks `ids` as the board shows them now, those still on it.
   */
  blocks(ids: readonly string[]): readonly SceneBlock[] {
    const read = this.#host.block;
    return read === undefined ? [] : ids.flatMap((id) => read(id) ?? []);
  }

  recentColors(): readonly string[] {
    return this.#host.palette?.colors() ?? this.#recent;
  }

  /**
   * Takes a custom color out of My colors, or this board's own list. Blocks keep it.
   */
  forgetColor(color: string): void {
    const palette = this.#host.palette;
    if (palette !== undefined) {
      palette.forget(color);
      return;
    }
    this.#recent = this.#recent.filter((kept) => kept !== color);
    this.#tell();
  }

  /**
   * The vault's brand colors, when the board has a vault keeping them.
   */
  get brand(): BrandPort | undefined {
    return this.#host.brand;
  }

  /**
   * Starts the eyedropper on blocks `ids` still on the board for `field` (#220).
   */
  eyedropper(ids: readonly string[], field: "fill" | "border" | "textColor"): void {
    const host = this.#host;
    const live = host.onBoard === undefined ? ids : ids.filter((id) => host.onBoard?.(id));
    if (live.length > 0) useBoardStore.getState().setPicking({ ids: live, field });
  }

  /**
   * Hears the colors change; returns the function that stops hearing.
   */
  subscribeColors(listener: () => void): () => void {
    const palette = this.#host.palette;
    if (palette !== undefined) return palette.subscribe(listener);
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * The board's tags, in name order (#231).
   */
  tags(): readonly Tag[] {
    return this.#host.tags?.() ?? [];
  }

  /**
   * Runs one of the tags popover's commands as one change; a block no longer on the board is
   * left out of the blocks it names.
   */
  runTags(command: TagCommand, input: Readonly<Record<string, unknown>>): void {
    const host = this.#host;
    const ids = Reflect.get(input, "ids");
    if (Array.isArray(ids)) {
      const live = ids.filter((id) => typeof id === "string" && (host.onBoard?.(id) ?? true));
      if (live.length === 0) return;
      host.runAction({ command, input: { ...input, ids: live } });
      return;
    }
    host.runAction({ command, input });
  }
}
