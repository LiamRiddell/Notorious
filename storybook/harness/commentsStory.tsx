/// <reference lib="dom" />
/**
 * @module
 * Comments on their own (#208, ADR-0192): the app's CommentLayer over an empty board area, fed by
 * a real `BoardComments` whose host keeps the threads in memory and answers the `board.comment.*`
 * commands as the board does (the author and the time are the host's, never the input's). The
 * fixture holds a thread by a person with a reply from an agent, a thread whose block was
 * deleted (a free pin), and optionally a draft on this device. Every command is recorded in
 * COMMENT_CALLS for the plays to read.
 */
import { type ReactNode, useLayoutEffect, useMemo, useRef } from "react";
import type { CommentAuthor, CommentThread } from "@notorious/protocol";
import {
  BoardComments,
  type CommentHost,
} from "../../packages/plugin-comments/src/boardComments.ts";
import { BoardPresence } from "../../packages/app/src/boardChrome.tsx";
import { CommentLayer } from "../../packages/plugin-comments/src/commentLayer.tsx";
import {
  CommentsButton,
  CommentsPanel,
} from "../../packages/plugin-comments/src/commentsPanel.tsx";
import type { PageCall } from "../../packages/app/src/toolSlots.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import type { DeviceStorage } from "../../packages/app/src/deviceStorage.ts";

/**
 * The comments story's arguments.
 */
export interface CommentsStoryArgs {
  /**
   * The id of the thread whose card is open, or none.
   */
  readonly open?: string;
  /**
   * Whether the device holds a draft of a comment not yet posted.
   */
  readonly draft?: boolean;
  /**
   * Whether the Comments panel is open beside the pins (#209).
   */
  readonly panel?: boolean;
  /**
   * Whether resolved threads are shown, on the board and in the panel (#209); hidden when left
   * out, as for a person who never showed them.
   */
  readonly resolved?: boolean;
  /**
   * Whether the agent's reply in the first thread is one no other device holds yet (#943).
   */
  readonly unsynced?: boolean;
  /**
   * Whether every name and message is as long as a person might write one (#1113), to show that
   * the panel's rows and filters hold them without clipping.
   */
  readonly long?: boolean;
  /**
   * How many more threads the board holds, each a pin on the board, for the panel's long list
   * (#1446).
   */
  readonly many?: number;
  /**
   * Whether the person hid the pins with Shift+C (#1804); shown when left out.
   */
  readonly hidden?: boolean;
  /**
   * Whether the board refuses every reply and new thread, as a locked board or a lost connection
   * would (#1804), so the plays can see a refused post keep what was typed.
   */
  readonly refuse?: boolean;
  /**
   * The board zoom, as a factor (1 when left out): the first thread's pin stays where it is at
   * 100%, so the measured screenshots at 25, 100 and 400% read the same pin and card (E4, #1804).
   */
  readonly zoom?: number;
}

/**
 * Every command the comments ran, oldest first.
 */
export const COMMENT_CALLS: {
  command: string;
  input: Readonly<Record<string, unknown>>;
}[] = [];

/**
 * The comments the last story drew, for the plays.
 */
export const COMMENT_STATE: { current: BoardComments | null } = {
  current: null,
};

const ANA: CommentAuthor = { kind: "person", name: "Ana Reyes" };
const SCOUT: CommentAuthor = { kind: "agent", name: "Scout" };
const BEN: CommentAuthor = { kind: "person", name: "Ben Okafor" };
const NOW = Date.now();

/**
 * `count` more threads, pins in a grid across the board, each with one message.
 */
function manyThreads(count: number): CommentThread[] {
  return Array.from({ length: Math.max(0, Math.min(count, 5_000)) }, (_, at) => ({
    id: `many-${at}`,
    anchor: { type: "board" as const, x: 40 + (at % 50) * 24, y: 520 + Math.floor(at / 50) * 24 },
    createdBy: at % 2 === 0 ? BEN : SCOUT,
    messages: [{
      id: "m1",
      author: at % 2 === 0 ? BEN : SCOUT,
      text: `Thread ${at + 1} of the long list`,
      createdAt: NOW - at * 60_000,
      mentions: [],
    }],
  }));
}

/**
 * The threads the story starts with.
 */
function fixture(): CommentThread[] {
  return [
    {
      id: "t1",
      anchor: { type: "board", x: FIRST_PIN.x, y: FIRST_PIN.y },
      createdBy: ANA,
      messages: [
        {
          id: "m1",
          author: ANA,
          text: "Should this column be wider?\n<b>Not markup</b>",
          createdAt: NOW - 3_600_000,
          mentions: [],
        },
        {
          id: "m2",
          author: SCOUT,
          text: "Yes, @Ana Reyes: the longest label is 14% over. See https://example.com/labels.",
          createdAt: NOW - 600_000,
          mentions: [ANA],
        },
      ],
    },
    {
      id: "t2",
      anchor: {
        type: "block",
        block: "gone",
        x: 0.5,
        y: 0.5,
        at: { x: 520, y: 320 },
      },
      createdBy: BEN,
      messages: [{
        id: "m1",
        author: BEN,
        text: "Attached block was deleted",
        createdAt: NOW - 86_400_000,
        mentions: [],
      }],
    },
    {
      id: "t3",
      anchor: { type: "board", x: 640, y: 120 },
      createdBy: BEN,
      messages: [{
        id: "m1",
        author: BEN,
        text: "Typo in the title, fixed now",
        createdAt: NOW - 172_800_000,
        mentions: [],
      }],
      resolved: { by: ANA, at: NOW - 100_000_000 },
    },
    {
      id: "t4",
      anchor: { type: "board", x: 720, y: 420 },
      createdBy: SCOUT,
      messages: [{
        id: "m1",
        author: SCOUT,
        text: "I checked every link on this board; two are broken.",
        createdAt: NOW - 1_200_000,
        mentions: [],
      }],
    },
  ];
}

/**
 * A name that no row is wide enough for.
 */
const LONG_NAME = "Bartholomew Featherstonehaugh-Wolstenholme the Third";

/**
 * A message of several sentences with a word no line can hold.
 */
const LONG_TEXT = "Could we revisit the whole arrangement of this column before the review on " +
  "Thursday? The longest label, Supercalifragilisticexpialidocious-and-then-some, is far over.";

/**
 * The threads with long names and long messages in place of the short ones (#1113).
 */
function lengthened(threads: readonly CommentThread[]): CommentThread[] {
  const author = (one: CommentAuthor): CommentAuthor =>
    one.kind === "person" && one.name !== ANA.name ? { ...one, name: LONG_NAME } : one;
  return threads.map((thread) => ({
    ...thread,
    createdBy: author(thread.createdBy),
    messages: thread.messages.map((message) => ({
      ...message,
      author: author(message.author),
      text: message.id === "m1" ? LONG_TEXT : message.text,
    })),
  }));
}

/**
 * A page storage held in memory, with a draft in it when asked.
 */
function storage(draft: boolean): DeviceStorage {
  const values = new Map<string, string>();
  if (draft) {
    values.set(
      "comments.drafts.story",
      JSON.stringify({
        threads: [{
          id: "d1",
          anchor: { type: "board", x: 420, y: 140 },
          text: "Half written",
        }],
        replies: {},
      }),
    );
  }
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

/**
 * The read points after a read command, as the board keeps them for the person.
 */
function readsAfter(
  command: string,
  id: string,
  threads: readonly CommentThread[],
  reads: ReadonlyMap<string, string>,
): Map<string, string> {
  const next = new Map(reads);
  const newest = (thread: CommentThread) => thread.messages.at(-1)?.id ?? "";
  if (command === "board.comment.mark_all_read") {
    for (const thread of threads) next.set(thread.id, newest(thread));
  } else if (command === "board.comment.mark_read") {
    const thread = threads.find((one) => one.id === id);
    if (thread !== undefined) next.set(id, newest(thread));
  } else if (command === "board.comment.mark_unread") {
    next.delete(id);
  }
  return next;
}

/**
 * The threads after a resolve or a reopen.
 */
function resolvedAfter(
  command: string,
  id: string,
  threads: readonly CommentThread[],
): CommentThread[] {
  return threads.map((thread) => {
    if (thread.id !== id) return thread;
    if (command === "board.comment.resolve") {
      return { ...thread, resolved: { by: ANA, at: Date.now() } };
    }
    if (command === "board.comment.reopen") {
      const { resolved: _resolved, ...open } = thread;
      return open;
    }
    return thread;
  });
}

/**
 * Where the first thread's pin is on the board, and so on screen at 100%.
 */
const FIRST_PIN = { x: 220, y: 200 };

/**
 * The camera at `zoom` (a factor; 1 when it is not a usable one) that keeps the first thread's
 * pin where it is at 100%.
 */
export function storyCamera(zoom: number | undefined): { x: number; y: number; zoom: number } {
  // A zoom given in the story's address arrives as words; read it as a number either way.
  const value = Number(zoom ?? 1);
  const kept = Number.isFinite(value) && value > 0 ? value : 1;
  return { x: FIRST_PIN.x - FIRST_PIN.x / kept, y: FIRST_PIN.y - FIRST_PIN.y / kept, zoom: kept };
}

/**
 * The comments over a board area at the story's zoom, the first pin where it is at 100%.
 */
function made(args: CommentsStoryArgs): BoardComments {
  let threads = [
    ...(args.long === true ? lengthened(fixture()) : fixture()),
    ...manyThreads(args.many ?? 0),
  ];
  let reads = new Map<string, string>([["t3", "m1"]]);
  let count = 0;
  let comments: BoardComments | null = null;
  const apply = (
    command: string,
    input: Readonly<Record<string, unknown>>,
  ): void => {
    const text = typeof input["text"] === "string" ? input["text"] : "";
    const id = String(input["id"] ?? input["thread"] ?? "");
    const message = { author: ANA, createdAt: Date.now(), mentions: [] };
    if (command === "board.comment.add") {
      const anchor = input["anchor"];
      if (typeof anchor !== "object" || anchor === null) return;
      const board = {
        type: "board" as const,
        x: Number(Reflect.get(anchor, "x")),
        y: Number(Reflect.get(anchor, "y")),
      };
      threads = [...threads, {
        id,
        anchor: board,
        createdBy: ANA,
        messages: [{ id: "m1", text, ...message }],
      }];
    } else if (command === "board.comment.reply") {
      threads = threads.map((one) =>
        one.id === id
          ? {
            ...one,
            messages: [...one.messages, {
              id: `r${count++}`,
              text,
              ...message,
            }],
          }
          : one
      );
    } else if (command === "board.comment.remove") {
      threads = threads.filter((one) => one.id !== id);
    } else {
      reads = readsAfter(command, id, threads, reads);
      threads = resolvedAfter(command, id, threads);
    }
    comments?.load(
      threads,
      [...reads].map(([thread, message]) => ({ thread, message })),
    );
  };
  const host: CommentHost = {
    view: () => ({
      camera: storyCamera(args.zoom),
      viewport: { width: 960, height: 640 },
      blockAt: () => undefined,
      blockName: () => undefined,
      lookup: {
        block: () => undefined,
        connectorEnds: () => undefined,
        connectorPoint: () => undefined,
      },
    }),
    run: (command, input) => {
      COMMENT_CALLS.push({ command, input });
      // A refusing board takes no post; the comments keep what was typed.
      const posting = command === "board.comment.reply" || command === "board.comment.add";
      if (args.refuse === true && posting) return Promise.resolve(false);
      apply(command, input);
      return Promise.resolve(true);
    },
    follow: (href) => void COMMENT_CALLS.push({ command: "app.link.follow", input: { href } }),
    me: () => ANA,
    peers: () => [BEN, SCOUT],
    newId: () => `n${count++}`,
    glideTo: () => {},
    copyLink: (thread) =>
      void COMMENT_CALLS.push({ command: "app.comment.copy_link", input: { thread } }),
  };
  comments = new BoardComments("story", host, storage(args.draft === true));
  comments.load(threads, [{ thread: "t3", message: "m1" }]);
  if (args.unsynced === true) comments.setUnsynced(new Set(["t1/m2"]));
  if (args.open !== undefined) comments.show(args.open);
  COMMENT_STATE.current = comments;
  return comments;
}

/**
 * The comment layer over an empty board area.
 */
export function CommentsStory(args: CommentsStoryArgs): ReactNode {
  const comments = useMemo(() => {
    COMMENT_CALLS.length = 0;
    return made(args);
  }, [args.open, args.draft, args.long, args.many, args.refuse, args.zoom]);
  const surface = useRef<HTMLDivElement>(null);
  // The panel is open or closed as the story says, the pins are shown, and resolved ones only
  // when the story asks. A layout effect, so the store holds the story's state before the first
  // frame is drawn and before any play acts: a passive effect can run after the play's first
  // press and close the panel that press opened.
  useLayoutEffect(() => {
    useBoardStore.getState().setCommentsPanelOpen(args.panel === true);
    useBoardStore.getState().setCommentsShown(args.hidden !== true);
    useBoardStore.getState().setCommentsResolvedShown(args.resolved === true);
  }, [args.panel, args.resolved, args.hidden]);
  return (
    <div
      className="relative h-screen w-full overflow-hidden"
      style={{ background: "var(--canvas)" }}
      data-comments-story=""
      ref={surface}
    >
      <CommentLayer comments={comments} />
      <BoardPresence
        insets={null}
        surface={surface}
        run={runPanel}
        trailing={<CommentsButton comments={comments} run={runPanel} />}
      />
      <CommentsPanel
        comments={comments}
        insets={null}
        surface={surface}
        run={runPanel}
      />
    </div>
  );
}

/**
 * What the panel and the button run in the story: each call kept for the plays, and the panel
 * opened, closed or switched as `app.comments.panel` asks.
 */
function runPanel(call: PageCall): void {
  const input = typeof call.input === "object" && call.input !== null ? call.input : {};
  COMMENT_CALLS.push({
    command: call.command,
    input: Object.fromEntries(Object.entries(input)),
  });
  if (call.command === "app.comments.panel") {
    const visible = Reflect.get(input, "visible");
    const store = useBoardStore.getState();
    store.setCommentsPanelOpen(
      typeof visible === "boolean" ? visible : !store.commentsPanelOpen,
    );
  }
  if (call.command === "app.comments.show_resolved") {
    useBoardStore.getState().setCommentsResolvedShown(
      Reflect.get(input, "visible") === true,
    );
  }
}
