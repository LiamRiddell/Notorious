/**
 * @module
 *
 * The vault service's start, tree, settings, templates, brand colors, style presets and moves.
 */
import { cleanName, type TreeEntry, TreeError, type VaultTree } from "@notorious/model";
import { readTemplateParts } from "./templateParts.ts";
import {
  type BlockStyle,
  type BrandColor,
  type RailLayoutSetting,
  type Retention,
  type StylePreset,
  type Template,
} from "@notorious/protocol";
import { getBlob, putBlob } from "./blobs.ts";
import { createBoard, type TreeChange } from "./boards.ts";
import { VaultServiceState } from "./vaultServiceState.ts";

/**
 * The vault service's start, tree, settings, templates, brand colors, style presets and moves.
 */
export abstract class VaultServiceTree extends VaultServiceState {
  /**
   * The migration of ADR-0186, run each time the vault opens: every board at the top of the
   * tree moves into the Unfiled project (made when the tree has none), as one ordinary tree
   * change saved with the next chunk. A tree with no top-level board is not written at all, so
   * this is idempotent, and a second device doing the same at once merges to the same tree
   * apart from, at worst, two projects named Unfiled that hold the boards each one moved.
   */
  protected async fileTopLevelBoards(): Promise<void> {
    if (this.tree.moveTopLevelBoardsToUnfiled() === 0) return;
    await this.saveTree(null);
  }

  /**
   * Every project and board, parents first.
   */
  entries(): TreeEntry[] {
    return this.tree.entries();
  }

  /**
   * Saves a tree edit as this device's next chunk, and answers the tree as it now is.
   */
  protected override async saveTree(
    created: string | null,
    board: string | null = null,
  ): Promise<TreeChange> {
    this.tree.commit();
    await this.treeStore.save();
    return { entries: this.entries(), created, board };
  }

  /**
   * Adds a project at the top, or inside another project.
   */
  async createProject(name: string, parent: string | null): Promise<TreeChange> {
    return await this.saveTree(this.tree.createProject(name, parent));
  }

  /**
   * Makes a new board document, and adds it to the tree.
   */
  async createBoard(name: string, parent: string | null): Promise<TreeChange> {
    // The name and parent are checked first, so a refused board leaves no document behind.
    cleanName(name);
    if (parent === null) {
      throw new TreeError("needs_parent", "a board needs a parent project: parent is required");
    }
    const isProject = (entry: TreeEntry) => entry.id === parent && entry.kind === "project";
    if (parent !== null && !this.entries().some(isProject)) {
      throw new TreeError("bad_parent", "only a project can hold boards");
    }
    const { id, store } = await createBoard(this.storage, this.replica);
    // Nothing of the other devices is seen yet, so the first look reads the schema once.
    this.boards.set(id, {
      store,
      timer: null,
      seen: "",
      looked: performance.now(),
    });
    return await this.saveTree(this.tree.createBoard(name, id, parent), id);
  }

  /**
   * Renames a project or a board.
   */
  async rename(entry: string, name: string): Promise<TreeChange> {
    this.tree.rename(entry, name);
    return await this.saveTree(null);
  }

  /**
   * Sets a project's or a board's icon and color; null for either puts back the default.
   */
  async setLook(entry: string, icon: string | null, tone: string | null): Promise<TreeChange> {
    this.tree.setLook(entry, icon, tone);
    return await this.saveTree(null);
  }

  /**
   * How long the vault keeps every change (retention.ts in the protocol).
   */
  retention(): Retention {
    return this.tree.retention();
  }

  /**
   * Sets how long the vault keeps every change, saved in the tree like any tree edit, and
   * answers the setting as it now is.
   */
  async setRetention(retention: Retention): Promise<Retention> {
    this.tree.setRetention(retention);
    await this.saveTree(null);
    return this.retention();
  }

  railLayout(): RailLayoutSetting {
    return this.tree.railLayout();
  }

  setRailLayout(pinned: readonly string[]): Promise<RailLayoutSetting> {
    return this.changeSetting((tree) => tree.setRailLayout(pinned), () => this.railLayout());
  }

  /**
   * The vault's brand colors in their order (#221, ADR-0182), at most 50.
   */
  brandColors(): BrandColor[] {
    return this.tree.brandColors();
  }

  protected async changeSetting<Answer>(
    change: (tree: VaultTree) => void,
    read: () => Answer,
  ): Promise<Answer> {
    await this.storage.assertInPlace();
    change(this.tree);
    await this.saveTree(null);
    return read();
  }

  protected changeBrandColors(change: (tree: VaultTree) => void): Promise<BrandColor[]> {
    return this.changeSetting(change, () => this.brandColors());
  }

  /**
   * Adds a brand color, before the color `before` or last for null.
   */
  addBrandColor(
    id: string,
    name: string,
    hex: string,
    before: string | null,
  ): Promise<BrandColor[]> {
    return this.changeBrandColors((tree) => tree.addBrandColor(id, name, hex, before));
  }

  /**
   * Renames a brand color. Blocks store the hex, so none of them changes.
   */
  renameBrandColor(id: string, name: string): Promise<BrandColor[]> {
    return this.changeBrandColors((tree) => tree.renameBrandColor(id, name));
  }

  /**
   * Removes a brand color. Blocks that use its hex keep it.
   */
  removeBrandColor(id: string): Promise<BrandColor[]> {
    return this.changeBrandColors((tree) => tree.removeBrandColor(id));
  }

  /**
   * The vault's templates by name (#228, ADR-0232), at most 200, as the app lists them.
   */
  templates(): Template[] {
    return this.tree.templates().map(({ fragment: _fragment, ...template }) => template);
  }

  protected changeTemplates(change: (tree: VaultTree) => void): Promise<Template[]> {
    return this.changeSetting(change, () => this.templates());
  }

  /**
   * Saves template `id`: its fragment (the JSON text a copy makes) and its preview picture, when
   * there is one, as blobs, then its entry in the tree. The blobs are written whole first, so a
   * full disk leaves no template naming a blob that is not there.
   */
  async addTemplate(
    id: string,
    name: string,
    description: string,
    blocks: number,
    fragment: string,
    preview: Uint8Array | null,
  ): Promise<Template[]> {
    await this.storage.assertInPlace();
    readTemplateParts(fragment, blocks, preview);
    const fragmentBlob = await putBlob(
      this.storage,
      new TextEncoder().encode(fragment),
      "json",
    );
    const previewBlob = preview === null ? null : await putBlob(this.storage, preview, "png");
    return await this.changeTemplates((tree) =>
      tree.addTemplate({
        id,
        name,
        description,
        blocks,
        fragment: fragmentBlob,
        ...(previewBlob === null ? {} : { preview: previewBlob }),
      })
    );
  }

  /**
   * Renames a template and, when given, sets its description.
   */
  renameTemplate(id: string, name: string, description?: string): Promise<Template[]> {
    return this.changeTemplates((tree) => tree.renameTemplate(id, name, description));
  }

  /**
   * Removes a template. Boards it was placed on keep their blocks.
   */
  removeTemplate(id: string): Promise<Template[]> {
    return this.changeTemplates((tree) => tree.removeTemplate(id));
  }

  /**
   * Template `id`'s fragment, as the JSON text it was saved as, read back from its blob and checked
   * against the blob's name; refused with `missing` for a template the vault does not hold.
   */
  async readTemplate(id: string): Promise<string> {
    const template = this.tree.templates().find((each) => each.id === id);
    if (template === undefined) throw new TreeError("missing", "no such template");
    return new TextDecoder().decode(await getBlob(this.storage, template.fragment));
  }

  /**
   * Moves a brand color to just before the color `before`, or last for null.
   */
  reorderBrandColor(id: string, before: string | null): Promise<BrandColor[]> {
    return this.changeBrandColors((tree) => tree.reorderBrandColor(id, before));
  }

  /**
   * The vault's style presets by name (#223, ADR-0233), at most 50.
   */
  stylePresets(): StylePreset[] {
    return this.tree.stylePresets();
  }

  protected changeStylePresets(change: (tree: VaultTree) => void): Promise<StylePreset[]> {
    return this.changeSetting(change, () => this.stylePresets());
  }

  /**
   * Saves a style preset with id `id`: the style a block of `kind` showed.
   */
  saveStylePreset(
    id: string,
    name: string,
    kind: string,
    style: BlockStyle,
  ): Promise<StylePreset[]> {
    return this.changeStylePresets((tree) => tree.saveStylePreset(id, name, kind, style));
  }

  /**
   * Renames a style preset.
   */
  renameStylePreset(id: string, name: string): Promise<StylePreset[]> {
    return this.changeStylePresets((tree) => tree.renameStylePreset(id, name));
  }

  /**
   * Removes a style preset. Blocks it was applied to keep their style.
   */
  removeStylePreset(id: string): Promise<StylePreset[]> {
    return this.changeStylePresets((tree) => tree.removeStylePreset(id));
  }

  /**
   * Stars a project or a board, or takes its star away.
   */
  async setStar(entry: string, starred: boolean): Promise<TreeChange> {
    this.tree.setStar(entry, starred);
    return await this.saveTree(null);
  }

  /**
   * Moves a project or a board into a project, or a project to the top of the vault with null,
   * as the last of its new siblings. A board is never moved out of every project.
   */
  async move(entry: string, parent: string | null): Promise<TreeChange> {
    if (parent === null && this.entries().some((it) => it.id === entry && it.kind === "board")) {
      throw new TreeError("needs_parent", "a board needs a parent project: parent is required");
    }
    this.tree.move(entry, parent);
    return await this.saveTree(null);
  }

  /**
   * Removes an entry from the tree. Board documents stay on disk, so history keeps them.
   */
  async remove(entry: string): Promise<TreeChange> {
    this.tree.remove(entry);
    return await this.saveTree(null);
  }
}
