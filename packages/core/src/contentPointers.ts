/**
 * @module
 * What a block's content view opens (#1666, ADR-0404 §2, ADR-0436): the document the block's own
 * pointer names on the board as it is now, never one the page names, of the type its kind accepts,
 * and the version the owning plugin here reads. A block that points at none, a kind that takes no
 * content, a type no plugin here registers, and a type whose plugin is off all open nothing.
 */
import { acceptedContent, type Board, contentTypeOf } from "@notorious/model";
import type { ContentFloor, ContentPointer } from "./contentViews.ts";
import type { AttachedVault } from "./attachedVault.ts";

/**
 * The document `block` of `board` points at, from the board as `board` reads it now, or null.
 */
export function pointedContent(board: Board | undefined, block: string): ContentPointer | null {
  const found = board?.block(block);
  const asset = found?.content?.asset;
  if (found === undefined || asset === undefined) return null;
  // A kind names the types it accepts; the first is the one it makes (a table's dataset).
  const type = acceptedContent(found.kind)[0];
  return type === undefined ? null : { document: asset, type };
}

/**
 * The plugin that owns content of `type` and the data version installed here for it, or null when
 * no plugin here registers the type or its plugin is off. The installed version is the one the
 * type's last step reaches.
 */
export function contentPluginOf(
  type: string,
  enabled: (plugin: string) => boolean,
): { readonly owner: string; readonly installed: number } | null {
  const joined = contentTypeOf(type);
  if (joined === undefined || !enabled(joined.owner)) return null;
  const installed = joined.part.steps.reduce(
    (highest, step) => Math.max(highest, step.from + 1),
    1,
  );
  return { owner: joined.owner, installed };
}

/**
 * Why no plugin here reads a pointed block's content (ADR-0404 §2, ADR-0434 §7): its type is one
 * no plugin here registers, made by a version this build has never heard of (`newer`); its plugin
 * is off (`plugin_off`); or its plugin is held back until its own release (`unreleased`).
 */
export interface ContentUnavailable {
  readonly unavailable: "newer" | "plugin_off" | "unreleased";
}

/**
 * What a pointed block's plugin answers about plugins: whether one is on, and whether one is held
 * back until its own release.
 */
export interface ContentPluginHost {
  isEnabled(plugin: string): boolean;
  isHeld(plugin: string): boolean;
}

/**
 * The plugin that reads content of `type` and its installed data version, or why none does. The
 * answer for a type never read as a plugin's own (a prototype name, a type of a later version) is
 * `newer`, since nothing here can say more.
 */
export function contentViewPlugin(
  type: string,
  host: ContentPluginHost,
): { readonly owner: string; readonly installed: number } | ContentUnavailable {
  const joined = contentTypeOf(type);
  if (joined === undefined) return { unavailable: "newer" };
  if (!host.isEnabled(joined.owner)) {
    return { unavailable: host.isHeld(joined.owner) ? "unreleased" : "plugin_off" };
  }
  return contentPluginOf(type, () => true) ?? { unavailable: "newer" };
}

/**
 * The floor for `plugin` that counts in the signed ledger of `vault` (ADR-0408 §1), read again from
 * its worker each time, or 0 when the vault sets none, and whether its window is open (§4). The
 * worker is asked as a board's open asks it (`AttachedVault.readFloors`), so one restarted under
 * the question is asked again of the fresh worker. A board with no vault has no floor; its load is
 * refused on its own.
 */
export async function vaultFloorOf(
  vault: Pick<AttachedVault, "readFloors"> | null,
  plugin: string,
): Promise<ContentFloor> {
  if (vault === null) return { floor: 0, window: false };
  const floors = await vault.readFloors();
  return { floor: floors.get(plugin) ?? 0, window: floors.open.has(plugin) };
}
