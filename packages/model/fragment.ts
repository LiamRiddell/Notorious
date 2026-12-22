/**
 * @module
 * @notorious/model/fragment: board fragments and copies (ADR-0066), without the CRDT.
 * The page imports this entry point to write and read the clipboard, and the story harness to
 * duplicate and paste as the core does, so neither bundles Loro.
 */
export {
  BOARD_FRAGMENT,
  type BoardFragment,
  boundsOfBlocks,
  FRAGMENT_FORMAT,
  FRAGMENT_VAULT_FORMAT,
  FRAGMENT_VERSION,
  type FragmentBlock,
  type FragmentConnector,
  fragmentConnector,
  fragmentOf,
  type FragmentProblemCode,
  type FragmentResult,
  type FragmentSource,
  isAmong,
  isFreeLine,
  MAX_FRAGMENT_BLOCKS,
  MAX_FRAGMENT_CONNECTORS,
  MAX_FRAGMENT_POINTS,
  MAX_FRAGMENT_REACTORS,
  MAX_FRAGMENT_TEXT,
  NEWER_FRAGMENT_MESSAGE,
  OLDER_FRAGMENT_MESSAGE,
  parentsFirst,
  plainFragmentSource,
  readFragment,
} from "./src/fragment.ts";
export { boundsOfFragment, type DrawnLine, linesFragment } from "./src/lineFragment.ts";
export {
  BUILT_IN_PREFIX,
  BUILT_IN_TEMPLATES,
  type BuiltInTemplate,
  builtInTemplate,
  isBuiltInId,
} from "./src/builtInTemplates.ts";
export {
  addOperations,
  type BoardPoint,
  copyBlock,
  copyOperations,
  type CopyPlacement,
  type CopyResult,
  type CopyShift,
  DUPLICATE_DIRECTIONS,
  DUPLICATE_GAP,
  type DuplicateDirection,
  type DuplicateRequest,
  duplicateShift,
  joinsFrames,
  newCopyId,
  shiftFits,
  shiftToward,
  withCarriedReactions,
} from "./src/copies.ts";
