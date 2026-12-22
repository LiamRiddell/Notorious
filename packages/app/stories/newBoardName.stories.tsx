/**
 * @module
 * A new board names itself (#2053): File > New board opens the board with its name open for typing
 * over, and the start card on the empty board takes the keyboard only once the name is done. The
 * story runs the real sequence the app runs: `makeShown` shows the board being made, opens it
 * with its name ready (one state), and the board loads under its pending screen, whose title the
 * island draws. The person types a name at once and presses Enter: the rename names the entry the
 * core made (not the pending screen's own id, which no entry has), the title says what was typed,
 * and only then does the start card hold the keyboard. Story files import only the harness and
 * the app's own parts (tools/boundaries.ts, ADR-0020).
 */
import { useState } from "react";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { typeInto } from "../../../storybook/harness/canvasControlsPlays.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { keyOnFocus } from "../../../storybook/harness/railPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { BoardIslandBody, type BoardIslandState } from "../src/boardIsland.tsx";
import { BoardPrompt } from "../src/boardPrompt.tsx";
import { makeShown, namePending, renameTarget, usePendingBoard } from "../src/newBoards.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { TreeChange, TreeEntry } from "../src/types.ts";

/**
 * The project the board is made in, and the board the core makes.
 */
const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan",
  parent: null,
  index: 0,
  documentId: null,
};
const MADE: TreeEntry = {
  id: "3@1",
  kind: "board",
  name: "Untitled board",
  parent: "1@1",
  index: 0,
  documentId: "01JB8Q00000000000000000NEW",
};
const CHANGE: TreeChange = { entries: [PROJECT, MADE], created: MADE.id, board: MADE.documentId };

/**
 * The entries a rename was sent to, which the window below records as the core would.
 */
const RENAMES: string[] = [];

/**
 * Nothing: what the start card's actions do here.
 */
function nothing(): void {}

/**
 * The window of a board being made: the island above and the empty board's start card below, the
 * island's board the pending one while it is made, as the app draws it, and a rename sent to the
 * entry `renameTarget` names.
 */
function Window(): React.ReactNode {
  const board = useAppStore((state) => state.board);
  const renaming = useAppStore((state) => state.renaming);
  const pending = usePendingBoard((state) => state.pending);
  const [entries, setEntries] = useState<readonly TreeEntry[]>([PROJECT, MADE]);
  const shown = pending ?? board;
  const island: BoardIslandState | null = shown === null ? null : {
    board: { id: shown.id, name: shown.name, project: null },
    vault: "My vault",
    working: false,
    renaming: renaming && shown !== null,
    menu: { open: false, items: [] },
    back: null,
    actions: {
      goTo: nothing,
      go: nothing,
      boardMenu: nothing,
      boardCommand: nothing,
      commitRename: (name) => {
        useAppStore.getState().setRenaming(false);
        const target = renameTarget(pending, shown.id);
        if (target === null || name === "" || name === shown.name) return;
        RENAMES.push(target);
        setEntries(entries.map((entry) => entry.id === target ? { ...entry, name } : entry));
        namePending(target, name);
      },
      cancelRename: () => useAppStore.getState().setRenaming(false),
    },
  };
  return (
    <div className="nui-app nui-root nui-canvas relative h-screen" data-entries={entries.length}>
      {island === null ? null : (
        <div className="absolute start-2 top-2 z-10">
          <BoardIslandBody state={island} />
        </div>
      )}
      {board === null ? null : (
        <BoardPrompt
          autoFocus={!renaming}
          onClose={nothing}
          actions={{
            addNote: nothing,
            ask: nothing,
            add: nothing,
            addStart: nothing,
            make: nothing,
          }}
        />
      )}
    </div>
  );
}

const meta: StoryMeta<Record<string, never>> = {
  title: "Board/New board names itself",
  render: () => <Window />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The field of the board's name, the island's rename field.
 */
function nameField(): HTMLInputElement | null {
  const field = document.querySelector('input[aria-label="Rename this board"]');
  return field instanceof HTMLInputElement ? field : null;
}

/**
 * The start card's text field.
 */
function startCardField(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-prompt-box] textarea, [data-prompt-box] input");
}

/**
 * File > New board, a name typed at once and Enter: the field of the name has the keyboard and the
 * start card does not, the rename names the entry the core made, the title says what was typed,
 * and the start card takes the keyboard once the name is done.
 */
export const NewBoardNamesItself: Story<Record<string, never>> = {
  name: "File > New board, type a name",
  play: async () => {
    RENAMES.length = 0;
    useAppStore.setState({ board: null, renaming: false });
    usePendingBoard.setState({ pending: null });
    // The press on New board: the board is made, opens with its name ready, and loads.
    await makeShown("Untitled board", PROJECT.id, () => Promise.resolve(CHANGE));
    await waitUntil(
      () => nameField() === document.activeElement && nameField() !== null,
      "the name",
    );
    // The start card is drawn but the keyboard is not on it, now or later while the name is typed.
    await waitUntil(() => startCardField() !== null, "the start card");
    expectTrue(
      startCardField() !== document.activeElement,
      "the start card does not take the keyboard",
    );
    const field = nameField();
    if (field === null) throw new Error("no name field");
    typeInto(field, "Weekly plan");
    expectTrue(nameField() === document.activeElement, "the name keeps the keyboard while typed");
    expectTrue(startCardField() !== document.activeElement, "the start card waits for the name");
    await keyOnFocus("Enter");
    // The rename went to the entry the core made, and the title says what was typed.
    await waitUntil(() => RENAMES.length === 1, "the rename sent");
    expectEqual(RENAMES[0], MADE.id, "the rename names the entry the core made");
    await waitUntil(
      () => document.querySelector(".nui-board-title__label")?.textContent === "Weekly plan",
      "the title says what was typed",
    );
    await waitUntil(() => startCardField() === document.activeElement, "the start card, once done");
  },
};
