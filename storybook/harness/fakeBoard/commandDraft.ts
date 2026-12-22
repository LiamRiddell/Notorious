/**
 * @module
 *
 * The copy of the board a run of command calls works on, the checks every call shares and the run of one call.
 */
import {
  type GestureEnd,
  type Point,
  type SceneBlock,
  type SceneConnector,
} from "@notorious/canvas";
import { insertInDraft } from "../fakeInsert.ts";
import { connectManyInDraft } from "../fakeReconnect.ts";
import { tableInDraft } from "../fakeTable.ts";
import { blockDefinition, lookPatch } from "@notorious/model/blocks";
import { type CommandCall, type FramingOptions } from "../../../packages/app/src/edits.ts";
import { frameInDraft } from "../fakeFrames.ts";
import { type DraftLayers, layerInDraft } from "../fakeLayers.ts";
import { type DraftTags, tagInDraft } from "../fakeTags.ts";
import { imageInDraft } from "../fakeImages.ts";
import { layoutInDraft } from "../fakeLayout.ts";
import { foldInDraft } from "../fakeFolds.ts";
import { flipInDraft } from "../fakeFlips.ts";
import { reactInDraft } from "../fakeReactions.ts";
import { connectNearInDraft } from "../fakeNear.ts";
import { arrangeInDraft } from "../fakeStacking.ts";
import { groupInDraft, ungroupInDraft } from "../fakeGroups.ts";
import { lockedRefusal, lockInDraft } from "../fakeLocks.ts";
import { convertInDraft } from "../fakeConvert.ts";
import { formattedText, textListEdit } from "../fakeMarks.ts";
import { CORE_LIMITS } from "./fakeBoardTypes.ts";
import {
  addImageToDraft,
  addToDraft,
  changeBlock,
  collapseInDraft,
  copyInDraft,
  linkConvertInDraft,
  linkInDraft,
  originalInDraft,
  recognizeInDraft,
  removeFromDraft,
  removeInDraft,
  reparentInDraft,
  resized,
  retargeted,
  rotateInDraft,
  scaleInDraft,
  switchInDraft,
  unwrapInDraft,
  wrapInDraft,
} from "./blockDraftEdits.ts";
import {
  editedText,
  formatInDraft,
  pasteStyleInDraft,
  renamed,
  stickyShapeInDraft,
  stickySizeInDraft,
  styleInDraft,
} from "./styleDraftEdits.ts";
import {
  bendInDraft,
  connectInDraft,
  disconnectInDraft,
  floatInDraft,
  labelInDraft,
  reconnectInDraft,
  reverseInDraft,
  styleLinesInDraft,
} from "./connectorDraftEdits.ts";

/**
 * Whether a value is a finite number.
 */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Whether a value is a position the core accepts: finite and within MAX_COORDINATE.
 */
export function isCoordinate(value: unknown): value is number {
  return isFiniteNumber(value) && Math.abs(value) <= CORE_LIMITS.maxCoordinate;
}

/**
 * Whether a value is a size a block can have: from one board unit to MAX_SIZE.
 */
export function isSize(value: unknown): value is number {
  return isFiniteNumber(value) && value >= CORE_LIMITS.minSize &&
    value <= CORE_LIMITS.maxSize;
}

/**
 * Whether a value is an id the core accepts for a block or a connector.
 */
export function isItemId(value: unknown): value is string {
  return typeof value === "string" && CORE_LIMITS.itemId.test(value);
}

/**
 * Why `child` may not go into `parent`, or undefined when it may: the parent must be a frame
 * that is not the child and does not sit, at any depth, inside the child, as the core checks.
 */
export function parentRefusal(
  blocks: ReadonlyMap<string, SceneBlock>,
  child: string,
  parent: unknown,
): string | undefined {
  const frame = typeof parent === "string" ? blocks.get(parent) : undefined;
  if (frame === undefined || frame.id === child) return "not a frame";
  if (blockDefinition(frame.kind)?.canContain !== true) return "not a frame";
  // Walk up from the new parent: meeting the child means the frames would hold each other.
  let at: string | null = frame.id;
  for (let depth = 0; at !== null; depth++) {
    if (at === child || depth > CORE_LIMITS.maxFrameDepth) {
      return "frames in a loop";
    }
    at = blocks.get(at)?.parent ?? null;
  }
  return undefined;
}

/**
 * The blocks and connectors a run works on, copied so a refused run changes nothing, and the
 * ids it changed.
 */
export interface CommandDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly connectors: Map<string, SceneConnector>;
  readonly changedBlocks: Set<string>;
  readonly changedConnectors: Set<string>;
  /**
   * The blocks the run removed; absent in a draft that removes nothing.
   */
  readonly removedBlocks?: Set<string>;
  /**
   * The top-level blocks a duplicate or a paste added, and where their new ids come from; absent
   * in a draft that copies nothing.
   */
  readonly created?: string[];
  readonly newId?: (prefix: "b" | "c") => string;
  /**
   * Who runs the change (null for the person), where its moves take each block, and the blocks
   * before it, which the stored lock reads (#136); absent in a draft that checks no lock.
   */
  readonly writer?: string;
  /**
   * Told when a run makes a table's dataset (`board.table.add` asking for one), with the block it
   * is for and the plain value of its first content; absent in a draft that makes none.
   */
  readonly datasetMade?: (id: string, value: Readonly<Record<string, unknown>>) => void;
  readonly moves?: ReadonlyMap<string, Point>;
  readonly origin?: ReadonlyMap<string, SceneBlock>;
  /**
   * The board's layers as the run changes them (ADR-0134); absent in a draft that reads none.
   */
  readonly layers?: DraftLayers;
  /**
   * The board's tags as the run changes them (ADR-0123); absent in a draft that reads none.
   */
  readonly tags?: DraftTags;
}

/**
 * How the fake board's gestures treat frames (#110): Ctrl or Cmd at the release keeps every
 * block's frame; otherwise frames take in and let go of cards, no one else holding any.
 */
export function fakeFraming(end: GestureEnd | undefined): FramingOptions {
  if (end?.keepParents === true) return { keepParents: true };
  return { capture: { heldBy: () => undefined } };
}

/**
 * The commands that lock and unlock blocks in place (#136).
 */
const LOCK_COMMANDS: ReadonlySet<string> = new Set([
  "board.block.lock",
  "board.block.unlock",
  "board.block.unlock_all",
]);

/**
 * Applies one command call to a draft, or answers why it is refused. A block locked in place
 * refuses every change to it first, as the core refuses it (#136).
 */
export function applyCommand(
  draft: CommandDraft,
  call: CommandCall,
): string | undefined {
  const locked = lockedRefusal(draft, call);
  if (locked !== undefined) return locked;
  return LOCK_COMMANDS.has(call.command) ? lockInDraft(draft, call) : applyEdit(draft, call);
}

/**
 * Applies one command call that edits blocks or connectors, or answers why it is refused.
 */
function applyEdit(
  draft: CommandDraft,
  call: CommandCall,
): string | undefined {
  const input = call.input;
  // Each command checks its own input; anything it cannot use is a refusal, never a throw.
  switch (call.command) {
    case "board.block.add":
      return addToDraft(draft, input["block"]);
    case "board.image.add":
      return addImageToDraft(draft, input);
    case "board.block.move":
      return changeBlock(draft, input["id"], (block) => {
        if (!isCoordinate(input["x"]) || !isCoordinate(input["y"])) {
          return "not a position";
        }
        return { ...block, x: input["x"], y: input["y"] };
      });
    case "board.block.resize":
      return changeBlock(
        draft,
        input["id"],
        (block) => resized(block, input["w"], input["h"]),
      );
    case "board.block.reparent":
      return reparentInDraft(draft, input);
    case "board.block.rename":
      return changeBlock(
        draft,
        input["id"],
        (block) => renamed(block, input["title"]),
      );
    case "board.block.collapse":
    case "board.block.expand":
      return collapseInDraft(draft, call);
    case "board.text.insert":
    case "board.text.delete":
      return changeBlock(
        draft,
        input["id"],
        (block) => editedText(block, call),
      );
    default:
      return applyStructureEdit(draft, call);
  }
}

/**
 * Applies a command that removes, copies, arranges, groups or turns blocks, or hands any other
 * command on; answers undefined when applied and why when refused.
 */
function applyStructureEdit(
  draft: CommandDraft,
  call: CommandCall,
): string | undefined {
  const input = call.input;
  // Copies share one handler; grouping and rotation take their ids from the input.
  switch (call.command) {
    case "board.block.remove":
      return removeInDraft(draft, input);
    case "board.frame.unwrap":
      return unwrapInDraft(draft, input["ids"]);
    case "board.block.duplicate":
    case "board.blocks.paste":
    case "board.clipboard.paste":
    case "board.block.add_connected":
    case "board.sticky.add_next":
    case "board.mindmap.child":
    case "board.mindmap.sibling":
      return copyInDraft(draft, call);
    case "board.block.arrange":
      return arrangeInDraft(draft, call.input);
    case "board.link.retarget":
      return changeBlock(
        draft,
        input["block"],
        (block) => retargeted(block, input["target"]),
      );
    case "board.text.scale":
      return scaleInDraft(draft, input);
    case "board.frame.wrap":
      return wrapInDraft(draft, input);
    case "board.block.group":
      return groupInDraft(draft, input, (block) => addToDraft(draft, block));
    case "board.block.ungroup":
      return ungroupInDraft(
        draft,
        input["groups"],
        (id) => removeFromDraft(draft, id),
      );
    case "board.block.rotate":
      return rotateInDraft(draft, input["ids"], input["rotation"]);
    case "board.block.original_size":
      return originalInDraft(draft, input["ids"]);
    default:
      return applyOtherEdit(draft, call);
  }
}

/**
 * Applies a style, a shape switch (#114), a frame option, an image edit (#180), a layout command
 * (#89) or a connector edit, or answers why it is refused: each answers undefined when applied,
 * why when refused, and null when it is not one.
 */
function applyOtherEdit(
  draft: CommandDraft,
  call: CommandCall,
): string | undefined {
  const input = call.input;
  // The table's commands are planned by the real ones (#1250, fakeTable.ts).
  if (call.command.startsWith("board.table.")) return tableInDraft(draft, call, addToDraft);
  if (call.command === "board.block.fold") {
    return foldInDraft(draft, input["ids"], input["folded"]);
  }
  if (call.command === "board.block.react") {
    return reactInDraft(draft, input["id"], input["emoji"], input["on"]);
  }
  if (call.command === "board.block.connect_near") {
    return connectNearInDraft(draft, input, (line) => connectInDraft(draft, line));
  }
  if (call.command === "board.block.link") {
    return linkInDraft(draft, input["ids"], input["href"]);
  }
  if (call.command === "board.stroke.recognize") {
    return recognizeInDraft(draft, input);
  }
  if (call.command === "board.block.flip") {
    return flipInDraft(draft, input["ids"], input["axis"]);
  }
  return applyTextEdit(draft, call);
}

/**
 * Applies a command that formats text, restyles blocks or changes what kind they are, or hands
 * any other command on; answers undefined when applied and why when refused.
 */
function applyTextEdit(
  draft: CommandDraft,
  call: CommandCall,
): string | undefined {
  const input = call.input;
  // Marks over a block's text (#170).
  if (call.command === "board.text.format") {
    return changeBlock(
      draft,
      input["id"],
      (block) =>
        formattedText(
          block,
          input["from"],
          input["to"],
          input["mark"],
          input["value"],
        ),
    );
  }
  if (call.command === "board.blocks.format") {
    return formatInDraft(draft, input["ids"], input["mark"], input["value"]);
  }
  const listEdit = textListEdit(call.command, input);
  if (listEdit !== undefined) return changeBlock(draft, input["id"], listEdit);
  if (call.command === "board.block.style") {
    return styleInDraft(draft, input["ids"], input["patch"]);
  }
  if (call.command === "board.style.paste") {
    return pasteStyleInDraft(draft, input);
  }
  if (call.command === "board.block.convert") {
    return convertInDraft(draft, input["ids"], input["kind"]);
  }
  if (call.command === "board.shape.switch") {
    return switchInDraft(draft, input["ids"], input["shape"]);
  }
  if (call.command === "board.link.convert") {
    return linkConvertInDraft(draft, input["ids"], input["view"]);
  }
  if (call.command === "board.sticky.shape") {
    return stickyShapeInDraft(draft, input["ids"], input["shape"]);
  }
  if (call.command === "board.sticky.size") {
    return stickySizeInDraft(draft, input["ids"], input["size"]);
  }
  return applyScopedEdit(draft, call);
}

/**
 * Applies a layer, tag, frame, image, layout or connector command: each family answers null
 * when the command is not its own, so the first to own it decides.
 */
function applyScopedEdit(
  draft: CommandDraft,
  call: CommandCall,
): string | undefined {
  const layered = layerInDraft(draft, call.command, call.input);
  if (layered !== null) return layered;
  const tagged = tagInDraft(draft, call.command, call.input);
  if (tagged !== null) return tagged;
  const framed = frameInDraft(draft, call.command, call.input);
  if (framed !== null) return framed;
  const pictured = imageInDraft(draft, call.command, call.input);
  if (pictured !== null) return pictured;
  const laid = layoutInDraft(draft, call.command, call.input);
  return laid === null ? applyConnectorEdit(draft, call) : laid;
}

/**
 * Applies one command call that edits connectors, or answers why it is refused: drawing one,
 * removing several, or moving one's end.
 */
function applyConnectorEdit(
  draft: CommandDraft,
  call: CommandCall,
): string | undefined {
  const input = call.input;
  switch (call.command) {
    case "board.connector.add":
      return connectInDraft(draft, input);
    case "board.connector.add_many":
      return connectManyInDraft(draft, input);
    case "board.connectors.remove":
      return disconnectInDraft(draft, input["ids"]);
    case "board.connector.reconnect":
      return reconnectInDraft(draft, input);
    case "board.connector.style":
      return styleLinesInDraft(draft, input);
    case "board.connector.look": {
      // A look is its style fields, set as board.connector.style sets them (#516).
      const patch = lookPatch(input["look"]);
      return patch === null
        ? "no such look"
        : styleLinesInDraft(draft, { ids: input["ids"], patch });
    }
    case "board.connector.label":
      return labelInDraft(draft, input);
    case "board.connector.waypoints.set":
      return bendInDraft(draft, input);
    case "board.connector.reverse":
      return reverseInDraft(draft, input["ids"]);
    case "board.connector.insert_block":
      return insertInDraft(draft, input, { addToDraft, reconnectInDraft, connectInDraft });
    case "board.connector.float":
      return floatInDraft(draft, input);
    default:
      return "not a command the fake board runs";
  }
}
