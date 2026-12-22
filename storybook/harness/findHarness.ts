/**
 * @module
 * Find on the board in a story (#210): the app's own find over the story's scene, with a stand-in
 * for the one thing a story has no core for, the search index. The stand-in reads every block's
 * title and text and every connector's label, splits them into words the way the index does
 * (lower case, accents folded, punctuation dropped), and keeps the blocks in which each word of
 * the query starts some word. It answers the best-first list the index would, in board order,
 * so a story shows what the bar does with the answer: the count, the outlines, the dimming, the
 * steps and the camera.
 */
import { messageText } from "../../packages/app/src/boardMessage.ts";
import type { BoardScene } from "@notorious/canvas";
import {
  findKinds,
  occurrences,
  REPLACE_FILTERS,
  replaced,
  type ReplaceInput,
  wordsToFind,
} from "@notorious/commands";
import type { SkippedItem } from "@notorious/protocol";
import type { CommandCall } from "../../packages/app/src/edits.ts";
import { boardFind } from "../../packages/app/src/boardFindWiring.ts";
import type { BoardFind, ReplaceOutcome } from "../../packages/app/src/boardFind.ts";
import type { CanvasInsets } from "../../packages/app/src/canvasInsets.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import type { FakeBoard } from "./fakeBoard/fakeBoard.ts";

/**
 * The words of a text as the stand-in reads them.
 */
export function storyWords(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().normalize("NFD").replace(
    /\p{M}/gu,
    "",
  )
    .split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");
}

/**
 * Whether every word of the query starts a word of the text.
 */
export function storyMatches(text: string, query: string): boolean {
  const words = storyWords(text);
  const asked = storyWords(query);
  return asked.length > 0 &&
    asked.every((ask) => words.some((word) => word.startsWith(ask)));
}

/**
 * A stand-in for `board.text.replace` over the story's fake board (#1252): the app's own matcher
 * finds the words, a locked block is left and named as the board leaves it, and the changes go
 * in as the text and rename commands the fake board applies, one change and one undo step.
 */
export function storyReplace(
  fake: FakeBoard,
  input: ReplaceInput,
): Promise<ReplaceOutcome> {
  // The families, the words and the blocks to look at, as the command reads its input.
  const kinds = new Set(findKinds(input.types ?? REPLACE_FILTERS));
  const options = {
    matchCase: input.matchCase === true,
    wholeWord: input.wholeWord === true,
  };
  const words = wordsToFind(input.find, options.matchCase);
  const only = input.ids === undefined ? null : new Set(input.ids);
  const skipped: SkippedItem[] = [];
  const calls: CommandCall[] = [];
  let times = 0;
  let items = 0;
  // Each block of the chosen families that holds the words is changed, or named when locked.
  for (const block of fake.blocks()) {
    if (!kinds.has(block.kind) || (only !== null && !only.has(block.id))) {
      continue;
    }
    if (input.first === true && items > 0) break;
    const limit = input.first === true ? 1 : Number.MAX_SAFE_INTEGER;
    const text = occurrences(block.text, words, options, limit);
    const title = text.length > 0 ? [] : occurrences(block.title, words, options, limit);
    if (text.length + title.length === 0) continue;
    if (block.locked) {
      const by = block.lockedBy ?? undefined;
      skipped.push({
        id: block.id,
        kind: block.kind,
        reason: "locked",
        ...(by ? { by } : {}),
      });
      continue;
    }
    for (const span of text.toReversed()) {
      const id = block.id;
      calls.push({
        command: "board.text.insert",
        input: { id, at: span.at + span.length, text: input.replace },
      });
      calls.push({
        command: "board.text.delete",
        input: { id, at: span.at, length: span.length },
      });
    }
    if (title.length > 0) {
      const next = replaced(block.title, title, input.replace);
      calls.push({
        command: "board.block.rename",
        input: { id: block.id, title: next },
      });
    }
    times += text.length + title.length;
    items++;
  }
  if (calls.length > 0) fake.run(calls);
  return Promise.resolve({
    replaced: { occurrences: times, items, skipped: skipped.length },
    skipped,
  });
}

/**
 * Whether the stand-in index says an encrypted vault's saved index is off (#1485).
 */
let savedIndexOff = false;

/**
 * Makes the stand-in index say, or stop saying, that an encrypted vault's saved index is off.
 */
export function setSavedIndexOff(off: boolean): void {
  savedIndexOff = off;
}

/**
 * The find over a story's scene and fake board.
 */
export function harnessFind(
  scene: BoardScene,
  fake: FakeBoard,
  insets: CanvasInsets,
  focusBoard: () => void,
): BoardFind {
  return boardFind({
    // The stand-in index: a block matches when each word of the query starts one of its words.
    search: (query, kinds) => {
      const wanted = kinds === null ? null : new Set(kinds);
      const ids = [
        ...fake.blocks().filter((block) => wanted === null || wanted.has(block.kind)).filter((
          block,
        ) => storyMatches(`${block.title}\n${block.text}`, query)).map((
          block,
        ) => block.id),
        ...fake.connectors().filter(() => wanted === null || wanted.has("connector")).filter((
          line,
        ) => storyMatches(line.label, query)).map((line) => line.id),
      ];
      return Promise.resolve({ ids, total: ids.length, savedIndexOff });
    },
    scene: () => scene,
    insets,
    publish: (view) => useBoardStore.getState().setFind(view),
    replace: (input) => storyReplace(fake, input),
    endEdit: focusBoard,
    select: (blocks, connectors) => {
      fake.select(blocks);
      scene.setConnectorSelection(connectors);
    },
    say: (message) => fake.say(messageText(message)),
  });
}
