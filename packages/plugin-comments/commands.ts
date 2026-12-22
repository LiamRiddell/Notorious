/**
 * @module
 * @notorious/plugin-comments/commands: the comments plugin's commands and their plans alone, data
 * only, for the processes that keep a command registry and draw nothing: the core, its MCP gateway
 * and the board worker, which plans their edits. The page takes them with the rest of the plugin
 * from the main entry. See README.md (ADR-0364).
 */
export {
  COMMENT_ADD_INPUT,
  COMMENT_COMMANDS,
  COMMENT_STEP_INPUT,
  COMMENTS_COMMANDS,
} from "./src/commentCommands.ts";
export {
  commentAnswer,
  type CommentFilter,
  commentMatches,
  commentTextOf,
  MAX_LISTED_COMMENTS,
  mentionsFor,
  planCommentAdd,
  planCommentEdit,
  planCommentMove,
  planCommentRead,
  planCommentReadAll,
  planCommentRemove,
  planCommentReply,
  planCommentResolve,
  planCommentUnread,
} from "./src/commentPlans.ts";
