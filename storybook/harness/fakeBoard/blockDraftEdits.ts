/**
 * @module
 *
 * The block edits of a command run on a draft: adding, copying, moving into and out of parents, wrapping, removing, folding and changing a block's kind.
 */
import { type SceneBlock } from "@notorious/canvas";
import { CommandError, contentsOf, isBlankText, UNKNOWN_PLACE } from "@notorious/commands";
import { planWrap } from "@notorious/plugin-frames/commands";
import { planImageAdd } from "@notorious/plugin-images/commands";
import { IMAGE_ASSET, type ImageAsset, LINK_VIEWS, readHref } from "@notorious/protocol";
import { joinAroundInDraft } from "../fakeReconnect.ts";
import { check, number, object, optional, ownField, text } from "@notorious/validation";
import {
  BLOCK_DEFINITIONS,
  blockDefinition,
  type BlockKind,
  type ConnectorTarget,
  embedCardHeight,
  holdsBlocks,
  isBlockKind,
  isBoardId,
  keepsPreset,
  LINK_CARD,
  linkCardEmbed,
  normalizeRotation,
  readPreset,
  readStyle,
  readTarget,
} from "@notorious/model/blocks";
import { SHAPE } from "@notorious/plugin-shapes/model";
import { type CommandCall } from "../../../packages/app/src/edits.ts";
import { newBlockLayer } from "../fakeLayers.ts";
import { sceneRemovalSource } from "../../../packages/app/src/frameRemoval.ts";
import { strokeEdits } from "../fakeStrokes.ts";
import {
  addConnectedInDraft,
  addNextStickyInDraft,
  duplicateInDraft,
  mapNodeInDraft,
  pasteInDraft,
  pasteTextInDraft,
} from "../fakeCopies.ts";
import { keyOnTop } from "../fakeStacking.ts";
import { scaledText } from "../fakeText.ts";
import {
  type CommandDraft,
  isCoordinate,
  isItemId,
  isSize,
  parentRefusal,
} from "./commandDraft.ts";
import { styleInDraft } from "./styleDraftEdits.ts";
import { connectInDraft } from "./connectorDraftEdits.ts";

/**
 * Puts a block in a frame, or with a null parent at the top of the board, or answers why not.
 */
export function reparentInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  return changeBlock(draft, input["id"], (block) => {
    const parent = input["parent"];
    if (parent === null) return { ...block, parent: null };
    // Only a block's id can be a parent; parentRefusal says the same of anything else.
    if (typeof parent !== "string") return "not a frame";
    return parentRefusal(draft.blocks, block.id, parent) ??
      { ...block, parent };
  });
}

/**
 * Frames blocks on the draft, as `board.frame.wrap` does (#74): the same plan the core makes,
 * over the draft's blocks, each of its edits applied in turn.
 */
export function wrapInDraft(
  draft: CommandDraft,
  input: CommandCall["input"],
): string | undefined {
  const ids = input["ids"];
  const id = input["id"];
  if (!Array.isArray(ids) || !ids.every((each) => typeof each === "string")) {
    return "not ids";
  }
  if (id !== undefined && typeof id !== "string") return "not an id";
  let operations;
  try {
    operations = planWrap({ ids, ...(id === undefined ? {} : { id }) }, {
      block: (wanted) => draft.blocks.get(wanted),
      hasBlock: (wanted) => draft.blocks.has(wanted),
      frameTitles: () =>
        [...draft.blocks.values()].flatMap((block) =>
          blockDefinition(block.kind)?.canContain === true ? [block.title] : []
        ),
    });
  } catch (error) {
    if (error instanceof CommandError) return error.message;
    throw error;
  }
  // The frame first, then each block into it.
  for (const operation of operations) {
    const refused = operation.action === "add"
      ? addToDraft(draft, operation.block)
      : operation.action === "parent"
      ? changeBlock(
        draft,
        operation.id,
        (block) => ({ ...block, parent: operation.parent }),
      )
      : "not an edit framing makes";
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * Removes frames and keeps what they hold, one level up (`board.frame.unwrap`, #142): every one
 * must be a frame on the board.
 */
export function unwrapInDraft(draft: CommandDraft, ids: unknown): string | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return "not ids";
  for (const id of ids) {
    const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (block === undefined) return "no such block";
    if (blockDefinition(block.kind)?.canContain !== true) return "not a frame";
  }
  for (const id of ids) {
    const refused = removeFromDraft(draft, id);
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * Removes a block and the connectors that touch it; the blocks inside it go to the frame around
 * it, or the board, as the core hands them on (ADR-0093).
 */
export function removeFromDraft(draft: CommandDraft, id: unknown): string | undefined {
  const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
  if (block === undefined || draft.removedBlocks === undefined) {
    return "no such block";
  }
  const around = block.parent === null ? undefined : draft.blocks.get(block.parent);
  // What a frame or a group held goes to the frame or group around it (ADR-0126).
  const up = around !== undefined && holdsBlocks(around.kind) ? around.id : null;
  draft.blocks.delete(block.id);
  draft.changedBlocks.delete(block.id);
  draft.removedBlocks.add(block.id);
  for (const [connector, line] of draft.connectors) {
    if (line.from === block.id || line.to === block.id) {
      draft.connectors.delete(connector);
    }
  }
  for (const child of draft.blocks.values()) {
    if (child.parent !== block.id) continue;
    draft.blocks.set(child.id, {
      ...child,
      parent: up === child.id ? null : up,
    });
    draft.changedBlocks.add(child.id);
  }
  return undefined;
}

/**
 * Runs `board.block.remove`: with onlyIfBlank a block holding text stays and nothing changes
 * (#172); with contents what a frame holds goes too (#142); with reconnect the flow runs on
 * around it (#502).
 */
export function removeInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  if (input["onlyIfBlank"] === true && !blankInDraft(draft, input["id"])) {
    return undefined;
  }
  for (const flag of ["contents", "reconnect"]) {
    if (input[flag] !== undefined && typeof input[flag] !== "boolean") {
      return "not true or false";
    }
  }
  return removeWithContents(
    draft,
    input["id"],
    input["contents"] === true,
    input["reconnect"] === true,
  );
}

/**
 * Removes a block, and with `contents` what it holds at any depth first, inner blocks first, as
 * the core plans it (#142): a block locked in place stays with what it holds. With `reconnect`
 * what fed the block is joined to what it fed first (#502).
 */
function removeWithContents(
  draft: CommandDraft,
  id: unknown,
  contents: boolean,
  reconnect = false,
): string | undefined {
  if (typeof id !== "string" || !draft.blocks.has(id)) return "no such block";
  const inside = contents
    ? contentsOf(sceneRemovalSource([...draft.blocks.values()]), id).removed
    : [];
  if (reconnect) {
    const refused = joinAroundInDraft(draft, id, new Set([...inside, id]));
    if (refused !== undefined) return refused;
  }
  for (const each of [...inside, id]) {
    const refused = removeFromDraft(draft, each);
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * Whether the draft's block `id` holds no visible title or text, or is not there.
 */
function blankInDraft(draft: CommandDraft, id: unknown): boolean {
  const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
  return block === undefined ||
    (isBlankText(block.title) && isBlankText(block.text));
}

/**
 * Folds or unfolds the blocks a `board.block.collapse` or `board.block.expand` names, as the core
 * does: every id is checked first, so a missing block refuses the whole change.
 */
export function collapseInDraft(
  draft: CommandDraft,
  call: CommandCall,
): string | undefined {
  const ids = call.input["ids"];
  if (!Array.isArray(ids) || ids.length === 0) return "not ids";
  const collapsed = call.command === "board.block.collapse";
  if (ids.some((id) => typeof id !== "string" || !draft.blocks.has(id))) {
    return "no such block";
  }
  for (const id of ids) {
    changeBlock(draft, id, (block) => ({ ...block, collapsed }));
  }
  return undefined;
}

/**
 * Replaces one block in the draft with what `change` makes of it.
 */
export function changeBlock(
  draft: CommandDraft,
  id: unknown,
  change: (block: SceneBlock) => SceneBlock | string,
): string | undefined {
  const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
  if (block === undefined) return "no such block";
  const changed = change(block);
  if (typeof changed === "string") return changed;
  draft.blocks.set(block.id, changed);
  draft.changedBlocks.add(block.id);
  return undefined;
}

/**
 * Adds a block from a command's input, checking every field.
 */
export function addToDraft(draft: CommandDraft, value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return "not a block";
  const field = (name: string): unknown => Reflect.get(value, name);
  // Every field is checked before the block is made, so a refused add leaves nothing behind.
  const id = field("id");
  const kind = field("kind");
  const [x, y, w, h] = [field("x"), field("y"), field("w"), field("h")];
  const title = field("title");
  if (!isItemId(id) || draft.blocks.has(id)) return "not a new id";
  if (!isBlockKind(kind)) return "not a kind of block";
  if (!isCoordinate(x) || !isCoordinate(y) || !isSize(w) || !isSize(h)) {
    return "not a place and size";
  }
  const named = field("parent");
  const parent = typeof named === "string" ? named : null;
  if (
    parent !== null && parentRefusal(draft.blocks, id, parent) !== undefined
  ) {
    return "not a frame";
  }
  const target = field("target");
  const own = ownFields(kind, field);
  if (typeof own === "string") return own;
  // A layer named by its name, as the core reads it (ADR-0134).
  const onLayer = newBlockLayer(draft.layers, field("layer"));
  if (typeof onLayer === "string") return onLayer;
  const { points, image } = own;
  draft.blocks.set(id, {
    id,
    kind,
    x,
    y,
    w,
    h,
    title: typeof title === "string" ? title : "",
    // Its text as given, as the core keeps it (a note made from dropped text, #195).
    text: typeof field("text") === "string" ? String(field("text")) : "",
    parent,
    collapsed: false,
    z: keyOnTop(draft.blocks, kind, draft.connectors.values()),
    locked: false,
    lockedBy: null,
    // The style it starts with, read through its kind as the core reads it (a drawn text
    // block's fixed width, #171).
    style: readStyle(blockDefinition(kind) ?? BLOCK_DEFINITIONS.note, field("style")),
    ...(isBoardId(target) ? { target } : {}),
    ...onLayer,
    ...(points === undefined ? {} : { points }),
    ...(image === undefined ? {} : { image }),
    ...pointerFields(field("content")),
    ...framingFields(kind, field),
  });
  draft.changedBlocks.add(id);
  return undefined;
}

/**
 * The document a block points at (ADR-0404 section 2), when the add names one: a table over a
 * dataset, which the pointed-table probe adds (#1668). Anything but an own asset text is none.
 */
function pointerFields(content: unknown): Partial<SceneBlock> {
  const asset = typeof content === "object" && content !== null ? ownField(content, "asset") : null;
  return typeof asset === "string" ? { content: { asset } } : {};
}

/**
 * A frame's format, read as the core reads it (ADR-0090); nothing for a kind that is not framed.
 */
function framingFields(
  kind: BlockKind,
  field: (name: string) => unknown,
): Partial<SceneBlock> {
  if (blockDefinition(kind)?.fields.framing !== true) return {};
  return {
    preset: readPreset(field("preset")),
    contentHidden: field("contentHidden") === true,
    clip: field("clip") === true,
  };
}

/**
 * A drawing's points as the protocol takes them (ADR-0106): x, y and pressure for each of 1 to
 * 10,000 points, every one a finite number; undefined for anything else.
 */
function strokePoints(value: unknown): readonly number[] | undefined {
  if (!Array.isArray(value) || value.length < 3 || value.length > 30_000) {
    return undefined;
  }
  if (value.length % 3 !== 0) return undefined;
  const numbers = value.filter((item): item is number => Number.isFinite(item));
  return numbers.length === value.length ? Object.freeze(numbers) : undefined;
}

/**
 * The points a block of `kind` is added with: undefined for a kind not drawn from points sent
 * none, and null for a mismatch, points on another kind or a drawing without points it can draw.
 */
/**
 * The fields only some kinds take, checked as the core checks them: a board link's target, a
 * drawing's points (ADR-0106) and an image's picture (ADR-0117), each needed by its kind and
 * refused on every other; or why not.
 */
function ownFields(
  kind: BlockKind,
  field: (name: string) => unknown,
):
  | {
    readonly points: readonly number[] | undefined;
    readonly image: ImageAsset | undefined;
  }
  | string {
  const definition = blockDefinition(kind);
  if ((definition?.fields.target === true) !== isBoardId(field("target"))) {
    return "not a target its kind takes";
  }
  const points = kindPoints(kind, field("points"));
  if (points === null) return "not points its kind takes";
  const image = check(IMAGE_ASSET, field("image"));
  if ((definition?.fields.image === true) !== image.ok) {
    return "not a picture its kind takes";
  }
  return { points, image: image.ok ? image.value : undefined };
}

/**
 * Adds an image centered on its point, as `board.image.add` plans it.
 */
export function addImageToDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const read = check(IMAGE_ADD_INPUT, input);
  if (!read.ok) return "not an image to add";
  const [add] = planImageAdd(read.value, UNKNOWN_PLACE);
  return add?.action === "add" ? addToDraft(draft, add.block) : "not an image to add";
}

/**
 * What `board.image.add` takes, as the fake board reads it.
 */
const IMAGE_ADD_INPUT = object({
  id: text({ max: 64 }),
  image: IMAGE_ASSET,
  x: number({ min: -1e9, max: 1e9 }),
  y: number({ min: -1e9, max: 1e9 }),
  w: optional(number({ min: 1, max: 1e6 })),
  text: optional(text({ max: 1_000 })),
  title: optional(text({ max: 500 })),
  parent: optional(text({ max: 64 })),
});

function kindPoints(
  kind: BlockKind,
  value: unknown,
): readonly number[] | undefined | null {
  const points = strokePoints(value);
  const drawn = blockDefinition(kind)?.fields.points === true;
  if (drawn !== (points !== undefined)) return null;
  return value === undefined || drawn ? points : null;
}

/**
 * One end of a connector as the draft takes it: a block that exists, or a free end's point
 * (ADR-0089); undefined for anything else.
 */
export function draftEnd(
  draft: CommandDraft,
  value: unknown,
): ConnectorTarget | undefined {
  const end = readTarget(value);
  return typeof end === "string" && !draft.blocks.has(end) ? undefined : end;
}

/**
 * Runs a duplicate or a paste on the draft, as the core plans and applies it.
 */
export function copyInDraft(
  draft: CommandDraft,
  call: CommandCall,
): string | undefined {
  const { created, newId } = draft;
  if (created === undefined || newId === undefined) {
    return "not a draft that copies";
  }
  const copy = { ...draft, created };
  // Each copying command plans its copy its own way; duplicate and paste are the fallbacks.
  if (call.command === "board.block.add_connected") {
    return addConnectedInDraft(copy, call.input, newId);
  }
  if (call.command === "board.sticky.add_next") {
    return addNextStickyInDraft(copy, call.input, newId);
  }
  if (
    call.command === "board.mindmap.child" ||
    call.command === "board.mindmap.sibling"
  ) {
    return mapNodeInDraft(
      copy,
      call.input,
      call.command.endsWith("child") ? "child" : "sibling",
      newId,
    );
  }
  if (call.command === "board.clipboard.paste") {
    return pasteTextInDraft(copy, call.input, newId);
  }
  return call.command === "board.block.duplicate"
    ? duplicateInDraft(copy, call.input, newId)
    : pasteInDraft(copy, call.input, newId);
}

/**
 * Sets each block of `ids` back to its kind's original size about its middle, as the core does
 * (#78): a kind with none is left out, and refused when no block named has one.
 */
export function originalInDraft(
  draft: CommandDraft,
  ids: unknown,
): string | undefined {
  if (!Array.isArray(ids)) return "not ids";
  let sized = 0;
  for (const id of ids) {
    const refused = changeBlock(draft, id, (block) => {
      const size = blockDefinition(block.kind)?.originalSize(block) ?? null;
      if (size === null) return block;
      sized++;
      const x = Math.round(block.x + (block.w - size.w) / 2);
      const y = Math.round(block.y + (block.h - size.h) / 2);
      return { ...block, x, y, w: size.w, h: size.h };
    });
    if (refused !== undefined) return refused;
  }
  return sized === 0 ? "bad_block" : undefined;
}

/**
 * A board link pointed at `target`, or why not, as `board.link.retarget` checks it.
 */
export function retargeted(block: SceneBlock, target: unknown): SceneBlock | string {
  if (blockDefinition(block.kind)?.fields.target !== true) {
    return "not a board link";
  }
  return isBoardId(target) ? { ...block, target } : "not a board id";
}

/**
 * Switches every shape `ids` names to the outline `shape`, as `board.shape.switch` does in the
 * core (#114): all or none, refused when a block is missing or is not a shape; the rest of its
 * style, its text and its connectors stay.
 */
export function switchInDraft(
  draft: CommandDraft,
  ids: unknown,
  shape: unknown,
): string | undefined {
  if (!Array.isArray(ids)) return "not ids";
  for (const id of ids) {
    const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (block === undefined) return "no such block";
    if (block.kind !== SHAPE.kind) return "not a shape";
  }
  return styleInDraft(draft, ids, { shape });
}

/**
 * Scales a text block on the draft, as `board.text.scale` does (fakeText.ts).
 */
export function scaleInDraft(
  draft: CommandDraft,
  input: CommandCall["input"],
): string | undefined {
  return changeBlock(
    draft,
    input["id"],
    (block) => scaledText(block, input["factor"], input["anchor"]),
  );
}

/**
 * Turns each block of `ids` to `rotation`, as the core does (ADR-0104): stored in (-180, 180], none
 * for 0; a kind that does not turn refuses it, and so does an angle that is no finite number.
 */
export function rotateInDraft(
  draft: CommandDraft,
  ids: unknown,
  rotation: unknown,
): string | undefined {
  if (!Array.isArray(ids)) return "not ids";
  if (typeof rotation !== "number" || !Number.isFinite(rotation)) {
    return "not an angle";
  }
  const turned = normalizeRotation(rotation);
  for (const id of ids) {
    const refused = changeBlock(draft, id, (block) => {
      if (blockDefinition(block.kind)?.rotatable !== true) return "bad_block";
      const { rotation: _old, ...rest } = block;
      return turned === 0 ? rest : { ...rest, rotation: turned };
    });
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * A block at a new size, or why not: a resize out of a frame preset's proportions makes the frame
 * custom, as the core does (ADR-0090).
 */
export function resized(
  block: SceneBlock,
  w: unknown,
  h: unknown,
): SceneBlock | string {
  if (!isSize(w) || !isSize(h)) return "not a size";
  const kept = block.preset === undefined || keepsPreset(block.preset, w, h);
  return { ...block, w, h, ...(kept ? {} : { preset: "custom" as const }) };
}

/**
 * Smart drawing (#168, ADR-0255): reads a stroke with the command's own planner and applies what
 * it plans, a shape, a connector or the removals of a scribble, or answers the planner's refusal.
 */
export function recognizeInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const edits = strokeEdits(draft, input);
  if (typeof edits === "string") return edits;
  for (const edit of edits) {
    let refused: string | undefined = "not a smart drawing edit";
    if (edit.action === "add") refused = addToDraft(draft, edit.block);
    else if (edit.action === "connect") refused = connectInDraft(draft, edit);
    else if (edit.action === "remove") {
      refused = removeFromDraft(draft, edit.id);
    }
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * Links each block of `ids` to `href`, or with null or blank text unlinks it, as the core does
 * (#226): an address no block may hold is refused, and so is a link card's taken away (#181).
 */
export function linkInDraft(
  draft: CommandDraft,
  ids: unknown,
  href: unknown,
): string | undefined {
  if (!Array.isArray(ids)) return "not ids";
  const blank = href === null ||
    (typeof href === "string" && href.trim() === "");
  const stored = blank ? null : readHref(href);
  if (stored === undefined) {
    return "not a web page, an email address or a block link";
  }
  for (const id of ids) {
    const card = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (
      stored === null && blockDefinition(card?.kind)?.fields.linkCard === true
    ) {
      return "a link card keeps its address";
    }
    const refused = changeBlock(draft, id, (block) => {
      const { href: _old, ...rest } = block;
      return stored === null ? rest : { ...rest, href: stored };
    });
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * Shows every link card `ids` names as `view`, as `board.link.convert` does in the core (#182):
 * all or none, refused when a block is missing or is not a link card, or, for an embed, when its
 * address is no listed video; an embed is 16:9 at its width, a card back at the plain height.
 */
export function linkConvertInDraft(
  draft: CommandDraft,
  ids: unknown,
  view: unknown,
): string | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return "not ids";
  const named = LINK_VIEWS.find((each) => each === view);
  if (named === undefined) return "not a link view";
  for (const id of ids) {
    const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (block === undefined) return "no such block";
    if (block.kind !== LINK_CARD.kind) return "not a link card";
    if (named === "embed" && linkCardEmbed(block) === undefined) {
      return "not a listed video";
    }
  }
  const styled = styleInDraft(draft, ids, {
    linkView: named === "embed" ? "embed" : null,
  });
  if (styled !== undefined) return styled;
  for (const id of ids) {
    changeBlock(draft, id, (block) => ({
      ...block,
      h: named === "embed" ? embedCardHeight(block.w) : LINK_CARD.defaultSize.h,
    }));
  }
  return undefined;
}
