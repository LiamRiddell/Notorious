/// <reference lib="dom" />
/**
 * @module
 * The comment keys on a board of their own (#1907): the comments plugin's real part over a small
 * board area, its real handlers behind the window's real shortcut dispatcher and key map, the
 * pins and the cards of the real layer, a Tab stop for the board and the polite live region the
 * part announces into. Nothing here presses for the person: the plays send keys and read what the
 * live region says and where the keyboard is, as a person with no pointer would.
 */
import { type ReactNode, useEffect, useMemo } from "react";
import { createRegistry } from "@notorious/commands";
import type { CommentAuthor, CommentThread } from "@notorious/protocol";
import type { BoardPartHost, BoardPartScene, PluginPort } from "@notorious/app/plugin";
import { KeyMap } from "../../packages/app/src/keyboard/keyMap.ts";
import {
  listenForShortcuts,
  type ShortcutHost,
} from "../../packages/app/src/keyboard/shortcutDispatcher.ts";
import { COMMENTS_COMMANDS } from "../../packages/plugin-comments/src/commentCommands.ts";
import { COMMENT_HANDLERS } from "../../packages/plugin-comments/src/commentHandlers.ts";
import { CommentsBoardPart } from "../../packages/plugin-comments/src/commentsBoardPart.ts";
import { CommentLayer } from "../../packages/plugin-comments/src/commentLayer.tsx";
import { ShownCommentsStore } from "../../packages/plugin-comments/src/commentShown.ts";
import { pluginPortStandIn } from "../../tools/testComposition/pluginPort.ts";

const ANA: CommentAuthor = { kind: "person", name: "Ana Reyes" };
const BEN: CommentAuthor = { kind: "person", name: "Ben Okafor" };
const SCOUT: CommentAuthor = { kind: "agent", name: "Scout" };

/**
 * A thread by `author` at board height `y`, with one message.
 */
function thread(id: string, author: CommentAuthor, y: number): CommentThread {
  return {
    id,
    anchor: { type: "board", x: 240, y },
    createdBy: author,
    messages: [{
      id: "m1",
      author,
      text: `Thread ${id}`,
      createdAt: y,
      mentions: [],
    }],
  };
}

/**
 * The threads on the board, top to bottom: two unread from Ben and one from Scout, and Ana's own
 * between them, which she has read as she wrote it. The third unread one is the last.
 */
export const KEY_THREADS: readonly CommentThread[] = Object.freeze([
  thread("u1", BEN, 120),
  thread("own", ANA, 220),
  thread("u2", SCOUT, 320),
  thread("u3", BEN, 420),
]);

/**
 * The board as the part sees it: 100%, a viewport the size of the story's area.
 */
const SCENE: BoardPartScene = {
  camera: { x: 0, y: 0, zoom: 1 },
  viewport: { width: 960, height: 640 },
  lookup: {
    block: (id) => id === KEY_BLOCK.id ? KEY_BLOCK : undefined,
    connectorEnds: () => undefined,
    connectorPoint: () => undefined,
  },
  visible: () => ({ x: 0, y: 0, w: 960, h: 640 }),
  blockAt: () => undefined,
  blockName: () => undefined,
};

/**
 * What the story keeps for the plays: the part, the words announced, in order, and the commands
 * the keys ran.
 */
export const COMMENT_KEYS: {
  part: CommentsBoardPart | null;
  announced: string[];
  ran: string[];
  selected: string | null;
  /**
   * Whether the window's shortcut listener is attached: the story's effect attaches it after the
   * first paint, and a key sent before that goes to nobody.
   */
  listening: boolean;
} = { part: null, announced: [], ran: [], selected: null, listening: false };

/**
 * The block the story's board holds, which a play may select.
 */
export const KEY_BLOCK = Object.freeze({ id: "b1", x: 600, y: 300, w: 200, h: 100 });

/**
 * The part's host: the board of the story, the words said into the live region.
 */
function hostOf(live: () => HTMLElement | null): BoardPartHost {
  return {
    now: () => 0,
    send: () => {},
    self: () => ({ session: "s1", name: ANA.name }),
    own: () => ANA,
    board: () => "01JB8Q00000000000000000BRD",
    blocks: () => [{ ...KEY_BLOCK, kind: "sticky" }],
    selection: () => [],
    say: () => {},
    announce: (words) => {
      COMMENT_KEYS.announced.push(words);
      const region = live();
      if (region !== null) region.textContent = words;
    },
    // A command the part asks for (a step from a card's reply box) runs by the plugin's handler.
    command: (name, input) => {
      COMMENT_KEYS.ran.push(name);
      const part = COMMENT_KEYS.part;
      if (part !== null) COMMENT_HANDLERS[name]?.run(input, portOf(part));
    },
    call: () => new Promise<never>(() => {}),
    scene: () => SCENE,
    run: () => Promise.resolve(true),
    camera: () => SCENE.camera,
    viewport: () => SCENE.viewport,
    glide: () => {},
    blockRect: () => undefined,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
  };
}

/**
 * The plugin's port over `part`: its comments part and nothing else.
 */
function portOf(part: CommentsBoardPart): PluginPort {
  return pluginPortStandIn({ part: (plugin) => plugin === "comments" ? part : undefined });
}

/**
 * The board's shortcut host: the comments commands' real keys, the editing scope while a text
 * field has the keyboard, and each command run by the plugin's real handler against the part.
 */
function shortcutHost(part: CommentsBoardPart): ShortcutHost {
  const registry = createRegistry([COMMENTS_COMMANDS]);
  const port = portOf(part);
  return {
    map: KeyMap.from(registry),
    platform: "windows",
    context: (typing) => ({
      scope: typing ? "editing" : COMMENT_KEYS.selected === null ? "canvas" : "selection",
      busy: false,
      singleKeys: true,
      canTypeInto: () => false,
      available: () => true,
    }),
    run: (action) => {
      if (action.kind !== "command") return;
      COMMENT_KEYS.ran.push(action.command);
      // A key with a target has the one selected block's id filled in, as the page does.
      const input = action.target !== undefined && COMMENT_KEYS.selected !== null
        ? { ...Object(action.input), [action.target]: COMMENT_KEYS.selected }
        : action.input;
      COMMENT_HANDLERS[action.command]?.run(input, port);
    },
  };
}

/**
 * The comment keys story: pins and cards, the board's Tab stop and the live region.
 */
export function CommentKeysStory(props: { readonly fields?: boolean } = {}): ReactNode {
  const part = useMemo(() => {
    COMMENT_KEYS.announced.length = 0;
    COMMENT_KEYS.ran.length = 0;
    COMMENT_KEYS.selected = null;
    COMMENT_KEYS.listening = false;
    const made = new CommentsBoardPart(
      hostOf(() => document.querySelector<HTMLElement>("[data-board-live]")),
      new ShownCommentsStore(),
      null,
    );
    made.comments.load(KEY_THREADS, []);
    COMMENT_KEYS.part = made;
    return made;
  }, []);
  useEffect(() => {
    const stop = listenForShortcuts(shortcutHost(part));
    COMMENT_KEYS.listening = true;
    return () => {
      COMMENT_KEYS.listening = false;
      stop();
    };
  }, [part]);
  return (
    <div
      className="relative h-screen w-full overflow-hidden"
      style={{ background: "var(--canvas)" }}
      data-comments-story=""
    >
      <div
        tabIndex={0}
        role="application"
        aria-label="Story board"
        data-board-focus=""
        className="nui-focus absolute inset-0"
      />
      <CommentLayer comments={part.comments} />
      <div
        role="status"
        aria-live="polite"
        data-board-live=""
        className="sr-only"
      />
      {props.fields === true ? <OtherFields /> : null}
    </div>
  );
}

/**
 * Text fields of the page that are not a comment's: a search box, a chat box and a sticky's inline
 * editor. Alt+PageDown and Alt+PageUp in them are theirs, never a step.
 */
function OtherFields(): ReactNode {
  return (
    <div
      className="absolute end-[var(--chrome-inset)] bottom-[var(--chrome-inset)] flex flex-col gap-[var(--space-2)]"
      data-other-fields=""
    >
      <input
        aria-label="Search"
        placeholder="Search the board"
        className="nui-comment-composer nui-focus text-body w-[calc(var(--control-md)*8)]"
      />
      <textarea
        aria-label="Chat"
        placeholder="Ask the assistant"
        rows={2}
        className="nui-comment-composer nui-focus text-body w-[calc(var(--control-md)*8)]"
      />
      <div
        role="textbox"
        aria-label="Sticky text"
        contentEditable
        suppressContentEditableWarning
        className="nui-comment-composer nui-focus text-body w-[calc(var(--control-md)*8)]"
      >
        Sticky text
      </div>
    </div>
  );
}
