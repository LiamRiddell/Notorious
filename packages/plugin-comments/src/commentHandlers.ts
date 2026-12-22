/**
 * @module
 * How the comments plugin's view commands run on the board's screen (#208, #209): whether the
 * pins show, whether resolved threads do and whether the Comments panel is open are the board
 * store's chrome, which the menus, the Comment tool and a reload read too (plugins.md, "The
 * comments plugin's seam"), so those three set it through the store's own setters. Starting a
 * comment reaches the open board's comments part through the board's port (`BoardPort.part`,
 * ADR-0364); a board with no comments part (a page composed without it) refuses it by name.
 */
import { failure } from "@notorious/app/plugin";
import {
  PageCommandError,
  type PluginHandler,
  type PluginPort,
  useBoardStore,
} from "@notorious/app/plugin";
import { object, SHOWN_INPUT } from "@notorious/commands";
import { COMMENT_ID } from "@notorious/protocol";
import { COMMENT_ADD_INPUT, COMMENT_STEP_INPUT } from "./commentCommands.ts";
import type { StepDirection } from "./commentStepping.ts";
import { CommentsBoardPart } from "./commentsBoardPart.ts";

/**
 * `app.comment.add`: starts a comment and opens its card for typing.
 */
function addComment(input: unknown, port: PluginPort): void {
  const { block, connector, at } = COMMENT_ADD_INPUT.read(input, "input");
  const part = port.part("comments");
  if (!(part instanceof CommentsBoardPart)) {
    throw new PageCommandError("app.comment.add: this board has no comments");
  }
  part.add(block, at, connector);
}

/**
 * The input of `app.comment.copy_link`: the thread, an id the schema refuses to read as anything
 * else (a look-alike, an oversized or a prototype name).
 */
const COPY_LINK_INPUT = object({ thread: COMMENT_ID });

/**
 * What copying a link to a thread that is not on the board says.
 */
export const NO_THREAD_TO_LINK = "That comment is not on this board";

/**
 * `app.comment.copy_link`: copies the address of a thread, as a link to a block is copied.
 */
function copyThreadLink(input: unknown, port: PluginPort): void {
  const { thread } = COPY_LINK_INPUT.read(input, "input");
  const part = port.part("comments");
  if (!(part instanceof CommentsBoardPart)) {
    throw new PageCommandError("app.comment.copy_link: this board has no comments");
  }
  const link = part.threadLink(thread);
  if (link === null) port.say(failure(NO_THREAD_TO_LINK));
  else port.copyAddress?.(link, part.threadName(thread));
}

/**
 * `app.comment.next` and `app.comment.previous`: steps to the neighbor thread.
 */
function stepComment(direction: StepDirection): PluginHandler["run"] {
  return (input: unknown, port: PluginPort) => {
    const { unread } = COMMENT_STEP_INPUT.read(input, "input");
    const part = port.part("comments");
    if (!(part instanceof CommentsBoardPart)) {
      throw new PageCommandError("app.comment.next: this board has no comments");
    }
    part.step(direction, unread ?? true);
  };
}

/**
 * The comments plugin's view command handlers, by name.
 */
export const COMMENT_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.comments.toggle": {
    run: (input: unknown) => {
      const store = useBoardStore.getState();
      store.setCommentsShown(SHOWN_INPUT.read(input, "input").visible ?? !store.commentsShown);
    },
  },
  "app.comments.show_resolved": {
    run: (input: unknown) => {
      const store = useBoardStore.getState();
      store.setCommentsResolvedShown(
        SHOWN_INPUT.read(input, "input").visible ?? !store.commentsResolvedShown,
      );
    },
  },
  "app.comment.add": { run: addComment },
  "app.comment.copy_link": { run: copyThreadLink },
  "app.comment.next": { run: stepComment(1) },
  "app.comment.previous": { run: stepComment(-1) },
  "app.comments.panel": {
    run: (input: unknown) => {
      const store = useBoardStore.getState();
      store.setCommentsPanelOpen(
        SHOWN_INPUT.read(input, "input").visible ?? !store.commentsPanelOpen,
      );
    },
  },
});
