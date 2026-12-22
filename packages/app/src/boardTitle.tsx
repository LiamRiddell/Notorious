/**
 * @module
 * The board island's content (ADR-0462, which moves it out of the title bar where ADR-0416 put
 * it): the board's path "Project › Board" with its 16 `chevron-down`, the working sign while an
 * agent works on the board, and the board menu. The path is one ghost button, `control-lg` 40 in
 * `text-small` at 500: the project muted and shortened first, the board strong, each in its own
 * bidirectional isolate so a hostile name never reorders its neighbor, each cut with an ellipsis. A
 * press opens the board switcher (the navigation panel's search, Ctrl+O), a double press or F2
 * renames the board in place. Its tooltip and accessible name say where it is ("{board}, in
 * {project}, {vault}"). The board menu, `ellipsis-vertical`, opens the board menu
 * (boardIsland.tsx), which starts with the place. Left and Right move between Back, the path and
 * the menu (mirrored right to left); Shift+F10 opens the menu.
 */
import { type KeyboardEvent, type MouseEvent, type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { MAX_ENTRY_NAME } from "@notorious/protocol";
import { useTranslate } from "./language.ts";
import { choosesName, NAME_OFFERED } from "./offeredName.ts";

/**
 * The ids of the parts, which the board menu and the keys find them by.
 */
export const BOARD_TITLE_IDS = Object.freeze({
  back: "board-island-back",
  name: "board-island-path",
  menu: "board-island-menu",
});

/**
 * The parts in the bar's order.
 */
const TITLE_PARTS = ["back", "name", "menu"] as const;

/**
 * Where the board is: its name and, when known, its project and its vault.
 */
export interface BoardPlace {
  readonly board: string;
  readonly project: string | null;
  readonly vault: string | null;
}

/**
 * The words that say where the board is: "{board}, in {project}, {vault}", leaving out a part
 * that is not known.
 */
export function placeWords(place: BoardPlace): string {
  const around = [place.project, place.vault].filter((part): part is string =>
    part !== null && part.trim() !== ""
  );
  return around.length === 0 ? place.board : `${place.board}, in ${around.join(", ")}`;
}

/**
 * The part a Left or Right press moves to from `from`, in the bar's order (Home, the name, the
 * menu), mirrored right to left; null at an end or for any other key.
 */
export function titleStep(
  key: string,
  from: keyof typeof BOARD_TITLE_IDS,
  rtl: boolean,
  present: readonly (keyof typeof BOARD_TITLE_IDS)[] = TITLE_PARTS,
): keyof typeof BOARD_TITLE_IDS | null {
  const step = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
  if (step === 0) return null;
  const order = TITLE_PARTS.filter((part) => present.includes(part));
  const at = order.indexOf(from);
  if (at < 0) return null;
  return order[at + (rtl ? -step : step)] ?? null;
}

/**
 * What the board part is given.
 */
export interface BoardTitleProps extends BoardPlace {
  /**
   * Back to the board a board link opened this one from (#418), or null.
   */
  readonly back?:
    | { readonly label: string; readonly onBack: () => void }
    | null;
  readonly working: boolean;
  readonly renaming: boolean;
  /**
   * The name in the field is the app's offer and not yet the person's choice (#3922): the first
   * paste goes to the board, until a key or a press in the field chooses the name.
   */
  readonly nameOffered?: boolean;
  readonly boardMenuOpen: boolean;
  readonly boardMenu: ReactNode;
  readonly onSwitch: () => void;
  readonly onRename: () => void;
  readonly onBoardMenu: (open: boolean) => void;
  readonly onCommitRename: (name: string) => void;
  readonly onCancelRename: () => void;
}

/**
 * Moves the keyboard on a Left or Right press from one of the parts, Home included.
 */
export function moveAcross(event: KeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const from = TITLE_PARTS.find((part) => target !== null && target.id === BOARD_TITLE_IDS[part]);
  if (from === undefined || target === null) return;
  const present = TITLE_PARTS.filter((part) =>
    document.getElementById(BOARD_TITLE_IDS[part]) !== null
  );
  const to = titleStep(
    event.key,
    from,
    getComputedStyle(target).direction === "rtl",
    present,
  );
  if (to === null) return;
  const next = document.getElementById(BOARD_TITLE_IDS[to]);
  if (next === null) return;
  event.preventDefault();
  next.focus();
}

/**
 * The board's path and the board menu, in the board island.
 */
export function BoardTitle(props: BoardTitleProps): ReactNode {
  const t = useTranslate();
  const place = placeWords(props);
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.key === "F2" && event.target instanceof Element &&
      event.target.id === BOARD_TITLE_IDS.name
    ) {
      event.preventDefault();
      props.onRename();
    } else if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") {
      event.preventDefault();
      props.onBoardMenu(true);
    }
  };
  // A right-click on the name or the menu opens the board menu, not the webview's.
  const contextMenu = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    props.onBoardMenu(true);
  };
  return (
    <div
      className="nui-board-title"
      data-slot="board-title"
      data-renaming={props.renaming ? "true" : undefined}
      data-working={props.working ? "agent" : undefined}
      role="toolbar"
      aria-label={t("nav.path.label")}
      onKeyDown={keys}
      onContextMenu={contextMenu}
      // A double press on the name renames it in place; the kit's Button takes no handler for it.
      onDoubleClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest(`#${BOARD_TITLE_IDS.name}`) !== null
        ) {
          props.onRename();
        }
      }}
    >
      {props.back === null || props.back === undefined ? null : (
        <Nui.Button
          variant="ghost"
          size="icon-lg"
          surface="panel"
          icon="arrow-left"
          id={BOARD_TITLE_IDS.back}
          label={t("titleBar.backTo", { label: props.back.label })}
          aria-keyshortcuts="Alt+ArrowUp"
          className="nui-board-title__back"
          data-measure="board-island-back"
          onClick={props.back.onBack}
        />
      )}
      {props.renaming ? <RenameField {...props} /> : (
        <Nui.Button
          variant="ghost"
          size="lg"
          surface="panel"
          id={BOARD_TITLE_IDS.name}
          iconRight="chevron-down"
          data-tip={place}
          data-tip-note={t("titleBar.switchBoard")}
          aria-label={t("titleBar.boardName", { place })}
          aria-keyshortcuts="F2 Control+O Shift+F10"
          className="nui-board-title__name"
          data-measure="board-island-path"
          data-part="board"
          onClick={props.onSwitch}
        >
          {props.working
            ? (
              <span className="nui-board-title__working" data-tip={t("nav.working")}>
                <Nui.WorkingIcon size="sm" label="" />
              </span>
            )
            : null}
          {props.project === null || props.project.trim() === "" ? null : (
            <>
              <bdi className="nui-board-title__project">{props.project}</bdi>
              <Nui.Icon
                name="chevron-right"
                size="sm"
                className="nui-board-title__sep"
              />
            </>
          )}
          <bdi className="nui-board-title__label">{props.board}</bdi>
        </Nui.Button>
      )}
      <Nui.Button
        variant="ghost"
        size="icon-lg"
        surface="panel"
        icon="ellipsis-vertical"
        label={t("boardMenu.label")}
        data-tip={t("boardMenu.label")}
        popup="menu"
        open={props.boardMenuOpen}
        id={BOARD_TITLE_IDS.menu}
        className="nui-board-title__menu"
        data-measure="board-island-menu"
        aria-keyshortcuts="Shift+F10"
        onClick={() => props.onBoardMenu(!props.boardMenuOpen)}
      />
      {props.boardMenuOpen ? props.boardMenu : null}
    </div>
  );
}

/**
 * The board's name as a field in the pill's own place, in the same type.
 */
function RenameField(props: BoardTitleProps): ReactNode {
  const t = useTranslate();
  // An offered name stays the app's until a key or a press in the field chooses it (#3922).
  const [chosen, setChosen] = useState(false);
  const offered = props.nameOffered === true && !chosen;
  return (
    <span
      id={BOARD_TITLE_IDS.name}
      className="nui-board-title__name nui-board-title__rename text-small"
      data-part="board"
      data-renaming="true"
      {...(offered ? { [NAME_OFFERED]: "true" } : {})}
      onKeyDownCapture={(event) => {
        if (offered && choosesName(event)) setChosen(true);
      }}
      onPointerDownCapture={() => setChosen(true)}
    >
      <Nui.InlineText
        value={props.board}
        editing
        bare
        fit
        label={t("nav.board.rename")}
        maxLength={MAX_ENTRY_NAME}
        onCommit={(value: string) => props.onCommitRename(value)}
        onCancel={() => props.onCancelRename()}
      />
    </span>
  );
}
