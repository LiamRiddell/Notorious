/**
 * @module
 * What each way into an edit asks for, read from the kind's view (docs/architecture/
 * block-modules.md, Entering): a double click or a click on the block selected alone, Enter,
 * a key typed with it selected, and adding it. The board controller and the Storybook harness
 * both ask through these, so a story opens an edit exactly as the app does.
 */
import type { PlaceRequest, Point, SceneBlock } from "@notorious/canvas";
import { blockDefinition, type BlockStyle } from "@notorious/model/blocks";
import { viewOf } from "../blocks/registry.ts";
import { viewOfBlock } from "../placeholderView.ts";
import type { CommandCallOf, EditRequest } from "../blocks/shared/contract.ts";
import type { AddPlacement } from "../edits.ts";
import type { PendingKeys } from "./pendingKeys.ts";

/**
 * A double click or a click on the block selected alone, at a board point: the caret there, or
 * a name selected whole. A kind this build does not know asks for the caret there, which the
 * edit controller refuses with a message.
 */
export function pointerRequest(block: SceneBlock | undefined, at: Point): EditRequest {
  return viewOfBlock(viewOf, block)?.editing?.onPointer(at) ?? { entry: "pointer", caret: at };
}

/**
 * Enter with the block selected: its kind's choice, the text with the caret at its end by
 * default.
 */
export function enterRequest(block: SceneBlock | undefined): EditRequest {
  return viewOfBlock(viewOf, block)?.editing?.onEnter ?? { entry: "end" };
}

/**
 * F2 with the block selected (design specification §3.4, §3.5): for a kind with a block header
 * whose edit holds its title, the title with the whole name selected, so typing replaces it; null
 * for every other kind, whose F2 opens what Enter opens.
 */
export function renameRequest(block: SceneBlock | undefined): EditRequest | null {
  const view = viewOfBlock(viewOf, block);
  if (view?.definition.interaction.header === undefined) return null;
  const fields: readonly string[] = view.editing?.fields ?? [];
  return fields.includes("title") ? { field: "title", entry: "select-all" } : null;
}

/**
 * Whether F2 on the block does nothing: its kind opens something on activation (a board link) and
 * has no title to rename, or has a block header whose title is no field to edit (a picture's or a
 * group's), so F2 must not open what Enter opens (a crop, a step in). A kind that opens something
 * and also has a header title field (a link card, which zooms) is renamed.
 */
export function renameRefused(block: SceneBlock | undefined): boolean {
  if (renameRequest(block) !== null) return false;
  if (activationOf(block) !== null) return true;
  const headed = viewOfBlock(viewOf, block)?.definition.interaction.header !== undefined;
  return headed && renameRequest(block) === null;
}

/**
 * A printable key typed with the block selected alone, from its kind's interaction row (rule T4,
 * ADR-0417): a label kind's text replaced by the key (a sticky), the key added at the end of a
 * body kind's text, and null for a kind whose row does not edit on typing. No key (an IME's or a
 * dead key's first press) opens the field with its text selected for a label, so the composition
 * replaces it when it ends and leaves it as it was when it is canceled (#124), and with the caret
 * at its end for a body.
 */
export function typedRequest(block: SceneBlock | undefined, key: string): EditRequest | null {
  const view = viewOfBlock(viewOf, block);
  const typing = view?.definition.interaction.typing ?? "none";
  const editing = view?.editing ?? null;
  if (typing === "none" || editing === null) return null;
  const field = editing.onEnter.field;
  const at = field === undefined ? {} : { field };
  if (key !== "") return { ...at, entry: typing, seed: key };
  return { ...at, entry: typing === "replace" ? "select-all" : "end" };
}

/**
 * What opens after a block of `kind` is added, from its interaction row (rule T7, ADR-0417): the
 * kind's Enter request for a row that opens an edit on create, and null to only select it.
 */
export function addedRequest(kind: string): EditRequest | null {
  const view = viewOf(kind);
  if (view === undefined || view.definition.interaction.onCreate !== "edit") return null;
  return view.editing?.onEnter ?? null;
}

/**
 * Whether keys typed while a block of `kind` is made are kept for it (pass 10): its edit opens on
 * create, or typing on it opens one. A kind that takes no text leaves the keys to the board.
 */
export function keepsKeysOnCreate(kind: string): boolean {
  const view = viewOf(kind);
  if (view === undefined || view.editing === null) return false;
  const row = view.definition.interaction;
  return row.onCreate === "edit" || row.typing !== "none";
}

/**
 * What opens on a block of `kind` just added, `block` as the board drew it, with `typed` the keys
 * pressed while it was made (pass 10): the kind's edit on create; for a kind that waits selected,
 * the edit typing opens with the text typed first (taken off `typed`), as if typed on the
 * selected block; null to only select it, when no text was typed or the kind takes none.
 */
export function createdRequest(
  kind: string,
  block: SceneBlock | undefined,
  typed?: PendingKeys,
): EditRequest | null {
  const request = addedRequest(kind);
  if (request !== null || typed === undefined) return request;
  // A block the board has not sent back yet is read by its kind's view, so the keys typed while it
  // was made wait for it (the edit waits for the block) rather than fall away.
  const stand = block ?? standIn(kind);
  if (typedRequest(stand, "") === null) return null;
  const text = typed.takeLeadingText();
  return text === "" ? null : typedRequest(stand, text);
}

/**
 * A block of `kind` as far as the view's rows read it: its kind and nothing else, for the rows
 * that depend on the kind alone (typing, the field Enter opens).
 */
function standIn(kind: string): SceneBlock | undefined {
  const view = viewOf(kind);
  return view === undefined ? undefined : {
    id: "",
    kind,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
  };
}

/**
 * What a double click on the block, or Enter with it selected alone, runs in place of an edit,
 * for a kind with no text to edit that opens something (a board link opens its board,
 * ADR-0072); null for every other kind, whose double click and Enter open an edit.
 */
export function activationOf(block: SceneBlock | undefined): CommandCallOf | null {
  const opens = viewOfBlock(viewOf, block)?.opens ?? null;
  return block === undefined || opens === null ? null : opens(block);
}

/**
 * What a double click at board point `at` on the block opens: nothing when the point is on the
 * header's name, above the card, of a kind that renames there (a link card, whose card zooms), so
 * the double click renames it; otherwise what `activationOf` answers.
 */
export function activationAt(block: SceneBlock | undefined, at?: Point): CommandCallOf | null {
  const onName = at !== undefined && block !== undefined && at.y < block.y;
  return onName && renameRequest(block) !== null ? null : activationOf(block);
}

/**
 * Where a block of `kind` added at a point goes beside it (#171): the point at its kind's tool's
 * origin when there is one, the block's middle otherwise; and at `width` with the style its tool
 * draws with, when an add tool's drag drew that width, the point then its top left corner, and
 * at `height` too when the drag drew a whole box (a shape or a frame, #58). The style its tool
 * gives the flyout choice in use (`variant`, a shape's outline, #63) comes first. A click with a
 * preset chosen (a frame's A4, #86) places the preset's size with the point its top left corner,
 * and stores the preset; a drag draws any size, with none.
 */
export function addPlacement(
  kind: string,
  pointed: boolean,
  width?: number,
  height?: number,
  variant?: string,
): AddPlacement {
  const placement = placedBy(kind, pointed, width, height, variant);
  // The text its tool's choice starts the block with (a diagram's starter, #1905), by a click or a
  // drag alike.
  const text = viewOf(kind)?.tool?.addText?.(variant);
  return text === undefined ? placement : { ...placement, text };
}

/**
 * The placement `addPlacement` makes before the text its tool's choice gives: the origin, the
 * size, the preset and the style.
 */
function placedBy(
  kind: string,
  pointed: boolean,
  width?: number,
  height?: number,
  variant?: string,
): AddPlacement {
  const tool = viewOf(kind)?.tool ?? null;
  const chosen = tool?.addStyle?.(variant);
  if (width !== undefined) {
    const style = { ...chosen, ...tool?.drawnStyle };
    return {
      origin: { x: 0, y: 0 },
      width,
      ...(height === undefined ? {} : { height }),
      ...(Object.keys(style).length === 0 ? {} : { style }),
    };
  }
  const preset = tool?.addPreset?.(variant);
  if (preset !== undefined) {
    return {
      origin: { x: 0, y: 0 },
      width: preset.size.w,
      height: preset.size.h,
      preset: preset.preset,
      ...(chosen === undefined ? {} : { style: chosen }),
    };
  }
  const origin = pointed && tool?.origin !== undefined ? { origin: tool.origin } : {};
  // A click with a size chosen (a sticky's M or L, #150) makes it at that size about the point;
  // the kind's own size needs no saying.
  const size = tool?.addSize?.(variant);
  const own = blockDefinition(kind)?.defaultSize;
  const sized = size === undefined || (size.w === own?.w && size.h === own.h)
    ? origin
    : { ...origin, width: size.w, height: size.h };
  return chosen === undefined ? sized : { ...sized, style: chosen };
}

/**
 * The most times its own size a block made by a click at a low zoom grows to.
 */
export const MOST_ZOOMED_SIZE = 20;

/**
 * A click's placement sized to the zoom it is made at (ADR-0417 P1, parity): the size it would
 * have at 100%, its flyout size or its kind's own, divided by `zoom`, so a new sticky lands about
 * the same size on screen at 15% as at 100%, as the reference whiteboard's does. Held between the
 * kind's smallest size and MOST_ZOOMED_SIZE times its own. A preset (a frame's A4) keeps its size;
 * a text block and a drawing, which a click sizes by their text and ink, are left as they are, and
 * so is a zoom that is no number above zero.
 */
export function sizedToZoom(kind: string, placement: AddPlacement, zoom: number): AddPlacement {
  const definition = blockDefinition(kind);
  if (definition === undefined || placement.preset !== undefined) return placement;
  if (
    definition.interaction.drawToAdd !== "box" && definition.interaction.drawToAdd !== "box-ratio"
  ) {
    return placement;
  }
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom === 1) return placement;
  const own = definition.defaultSize;
  const w = placement.width ?? own.w;
  const h = placement.height ?? own.h;
  // One scale for both sides, so a square sticky stays square: never below its smallest size,
  // never past MOST_ZOOMED_SIZE times its own.
  const least = Math.max(definition.minimumSize.w / w, definition.minimumSize.h / h);
  const scale = Math.min(
    Math.max(1 / zoom, least),
    MOST_ZOOMED_SIZE * Math.min(own.w / w, own.h / h),
  );
  return { ...placement, width: Math.round(w * scale), height: Math.round(h * scale) };
}

/**
 * The style a drag with the add tool of `kind` adds it in, for the flyout choice in use: what its
 * preview is painted in while the drag draws it (ADR-0417 P2), or null for its kind's own style.
 */
export function drawnStyleOf(kind: string, variant: string | undefined): BlockStyle | null {
  return addPlacement(kind, true, 1, 1, variant).style ?? null;
}

/**
 * What a click with the add tool of `kind` places for the flyout choice in use, which the pointer
 * shows before the click: a preset's size from its top left corner (a frame's A4, #86), or a size
 * about the pointer in the color it adds (a sticky's, #150); null for a tool that shows nothing.
 */
export function placeRequest(kind: string, variant: string | undefined): PlaceRequest | null {
  const tool = viewOf(kind)?.tool ?? null;
  const preset = tool?.addPreset?.(variant);
  if (preset !== undefined) return preset.size;
  const size = tool?.addSize?.(variant);
  if (size === undefined) return null;
  const fill = tool?.addStyle?.(variant)?.fill ?? blockDefinition(kind)?.style.fill?.default;
  return { ...size, centered: true, ...(typeof fill === "string" ? { fill } : {}) };
}
