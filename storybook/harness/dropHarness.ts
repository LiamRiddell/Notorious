/// <reference lib="dom" />
/**
 * @module
 * Drops onto a story's board (#195, ADR-0117), as the board controller listens for them: files,
 * links and text dragged over the canvas show where they land and are added through the app's own
 * `listenToDrops` and `addItems`, onto the fake board; files dropped on a table's row are attached
 * to it through the tables plugin's board editor, its drop target (#1411, ADR-0400).
 */
import { messageText } from "../../packages/app/src/boardMessage.ts";
import { type BoardScene, boardToScreen, screenToBoard } from "@notorious/canvas";
import { listenToDrops } from "../../packages/app/src/boardDrop.ts";
import type { BoardClipboard } from "../../packages/app/src/boardClipboard.ts";
import { frameAt } from "../../packages/app/src/edits.ts";
import { addItems } from "../../packages/app/src/pictureAdd.ts";
import type { FakeBoard } from "./fakeBoard/fakeBoard.ts";
import type { FakeVault } from "./fakeVault.ts";
import { harnessAdding } from "./pictureAddHarness.ts";
import type { BoardEditor } from "../../packages/app/src/plugins/boardEditor.ts";

/**
 * Listens for drops on the story's board `element`, and answers how to stop.
 */
export function listenToHarnessDrops(
  element: HTMLElement,
  scene: BoardScene,
  fake: FakeBoard,
  vault: FakeVault,
  clipboard: BoardClipboard | null,
  editor: Pick<BoardEditor, "dropTarget">,
): () => void {
  return listenToDrops(element, {
    ready: () => true,
    boardPoint: (clientX, clientY) => {
      const box = element.getBoundingClientRect();
      const inside = clientX >= box.left && clientX <= box.right &&
        clientY >= box.top &&
        clientY <= box.bottom;
      return inside
        ? screenToBoard(scene.camera, {
          x: clientX - box.left,
          y: clientY - box.top,
        })
        : null;
    },
    frameAt: (point) => frameAt(fake.blocks(), point),
    show: (drop) => scene.showFileDrop(drop),
    add: (items, place) => addItems(items, place, harnessAdding(scene, fake, vault)),
    pasteTable: (rows, at) => clipboard?.pasteTable(rows, at) ?? Promise.resolve(),
    pasteContent: (content, at) => clipboard?.pasteContent(content, at) ?? Promise.resolve(),
    say: (message) => fake.say(messageText(message)),
    targetAt: (point) => {
      const id = scene.blockAt(boardToScreen(scene.camera, point));
      return id === undefined ? null : editor.dropTarget?.(id, point) ?? null;
    },
  });
}
