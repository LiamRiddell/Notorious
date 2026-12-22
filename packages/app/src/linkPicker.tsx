/**
 * @module
 * The board picker a board link is made or changed with (ADR-0072, docs/features/sub-board-links.md,
 * Making a link): the title bar switcher's own list (the kit's BoardSwitcherList) in a picking
 * form, over the top of the board. It lists this project's boards, or every board after All
 * projects, and every board whose name holds what is typed, each with its project; the board shown
 * is never in it, since a card cannot link to the board it is on. Choosing a board places its card
 * where Link a board was asked for, or points the card Change board was asked for at it; New
 * board makes a new sub board instead. Escape or a press outside closes it.
 */
import { type ReactNode, useState } from "react";
import { Nui, type NuiSwitcherBoard } from "@notorious/ui/kit";
import { BELOW_TOP_ISLANDS_CLASS } from "./islandClasses.ts";
import { translate } from "./language.ts";
import type { LinkPick } from "./store/boardStoreTypes.ts";
import type { TreeEntry } from "./types.ts";

/**
 * The most boards a list in the picker shows, as the switcher's results do.
 */
export const MAX_PICKED_ROWS = 200;

/**
 * The picker's lists: the boards of the shown board's project (or every board, after All
 * projects), and, while something is typed, every board whose name holds it. The board shown
 * is left out of both.
 */
export function linkPickerLists(
  entries: readonly TreeEntry[],
  shown: string,
  query: string,
  everyProject: boolean,
): { project: { name: string; boards: NuiSwitcherBoard[] }; results: NuiSwitcherBoard[] } {
  const projects = new Map(
    entries.filter((entry) => entry.kind === "project").map((entry) => [entry.id, entry.name]),
  );
  const boards = entries.filter((entry) =>
    entry.kind === "board" && entry.documentId !== null && entry.documentId !== shown
  );
  const row = (entry: TreeEntry): NuiSwitcherBoard => ({
    id: entry.id,
    title: entry.name,
    ...(entry.parent === null ? {} : { project: projects.get(entry.parent) ?? "" }),
  });
  const parent = entries.find((entry) => entry.documentId === shown)?.parent ?? null;
  const needle = query.trim().toLocaleLowerCase();
  const inProject = boards.filter((entry) => entry.parent === parent);
  const projectName = parent === null
    ? translate("linkPicker.noProject")
    : projects.get(parent) ?? "";
  return {
    project: everyProject
      ? { name: translate("linkPicker.all"), boards: boards.slice(0, MAX_PICKED_ROWS).map(row) }
      : { name: projectName, boards: inProject.slice(0, MAX_PICKED_ROWS).map(row) },
    results: needle === "" ? [] : boards
      .filter((entry) => entry.name.toLocaleLowerCase().includes(needle))
      .slice(0, MAX_PICKED_ROWS)
      .map(row),
  };
}

/**
 * The document of the board a picked row names, or null for a row that names no board the picker
 * offers (a project, the board shown, an entry that has gone, anything else).
 */
export function pickedDocument(
  entries: readonly TreeEntry[],
  shown: string,
  row: unknown,
): string | null {
  if (typeof row !== "string") return null;
  const entry = entries.find((item) => item.id === row && item.kind === "board");
  const document = entry?.documentId ?? null;
  return document === shown ? null : document;
}

/**
 * The picker over the board.
 */
export function LinkPicker(
  props: {
    readonly entries: readonly TreeEntry[];
    /**
     * The document id of the board shown.
     */
    readonly board: string;
    readonly pick: LinkPick;
    readonly onChoose: (document: string) => void;
    readonly onNewBoard: () => void;
    readonly onClose: () => void;
  },
): ReactNode {
  const [query, setQuery] = useState("");
  const [everyProject, setEveryProject] = useState(false);
  const lists = linkPickerLists(props.entries, props.board, query, everyProject);
  const label = "block" in props.pick ? "Change board" : "Link a board";
  return (
    <div
      className={`pointer-events-none absolute inset-x-0 ${BELOW_TOP_ISLANDS_CLASS} z-[var(--z-raised)] flex justify-center px-[var(--chrome-inset)]`}
      data-link-picker={"block" in props.pick ? "change" : "link"}
      data-edit-keep=""
    >
      <div className="pointer-events-auto">
        <Nui.Popover label={label} surface="glass" padding="sm" onClose={() => props.onClose()}>
          <Nui.BoardSwitcherList
            label={label}
            query={query}
            project={lists.project}
            results={lists.results}
            onAction={(name, detail) => {
              if (name === "query") setQuery(detail?.text ?? "");
              if (name === "close") props.onClose();
              if (name === "all-projects") setEveryProject(true);
              if (name === "new-board") props.onNewBoard();
              if (name !== "open") return;
              const document = pickedDocument(props.entries, props.board, detail?.id);
              if (document !== null) props.onChoose(document);
            }}
          />
        </Nui.Popover>
      </div>
    </div>
  );
}
