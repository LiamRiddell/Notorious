/**
 * @module
 * The board's own stop in the keyboard's order (#186): a ring round the canvas, drawn only while
 * the keyboard is on it, named by the board for assistive technology. It sits after who is here
 * and before the canvas controls, as the reference whiteboard's board does, and the pointer passes
 * through it. Board keys work while it has the keyboard, and "Skip to the board", B and F6 bring
 * the keyboard here (boardFocus.ts). Inside it a screen reader finds the blocks round the
 * selection, and beside it a live region says what changes (#229, boardReader.tsx).
 */
import { memo, type ReactNode, useEffect, useRef } from "react";
import { BOARD_CONTRAST_CSS } from "./boardContrast.ts";
import { BOARD_GROUND_CSS } from "./boardBackground.ts";
import { BOARD_STOP, focusBoard, REGION, watchRegions } from "./boardFocus.ts";
import { translate } from "./language.ts";
import { regionWordsKey, runSkipCommand } from "./regionSkips.ts";
import { useAnnouncementStore } from "./announcementStore.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { useTranslate } from "./language.ts";
import {
  BoardAnnouncements,
  MirrorGroups,
  type ReaderSource,
  useBoardReader,
} from "./boardReader.tsx";

/**
 * The board's stop, over the whole canvas.
 */
export const BoardStop = memo(function BoardStop(
  props: {
    readonly name: string;
    /**
     * The blocks on screen, for the screen reader's mirror (#229), and how often they change.
     */
    readonly source?: ReaderSource | null;
    readonly revision?: number;
  },
): ReactNode {
  const translate = useTranslate();
  const marks = { [BOARD_STOP]: "", [REGION]: "board" };
  const { mirror, spoken, chips, arrived } = useBoardReader(
    props.source ?? null,
    props.revision ?? 0,
  );
  return (
    <>
      <div
        {...marks}
        tabIndex={0}
        role="application"
        aria-roledescription={translate("stp.role")}
        aria-label={translate("stp.label", { name: props.name })}
        {...(mirror.active === null ? {} : { "aria-activedescendant": mirror.active })}
        onFocus={(event) => {
          const here = event.target === event.currentTarget;
          // The keyboard has come: the agents' chips it can reach are read again.
          if (here) arrived();
          props.source?.header?.stopFocused?.(
            here && event.currentTarget.matches(":focus-visible"),
          );
        }}
        onBlur={(event) => {
          if (event.target === event.currentTarget) props.source?.header?.stopFocused?.(false);
        }}
        className="pointer-events-none absolute inset-0 z-[var(--z-canvas)] rounded-[inherit] outline-none focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-selection focus-visible:ring-inset"
      >
        <MirrorGroups mirror={mirror} header={props.source?.header} chips={chips} />
      </div>
      <BoardAnnouncements spoken={spoken} />
      {/* The chrome's edges and focus outlines in Windows high contrast (#230). */}
      <style>{BOARD_CONTRAST_CSS}</style>
      {/* The ink of text drawn straight on a board with a background of its own (#222). */}
      <style>{BOARD_GROUND_CSS}</style>
    </>
  );
});

/**
 * Runs the command a skip link stands for on the board on screen, saying why when it is refused.
 */
function skipTo(command: string): void {
  // The commands arrive once the board's screen has opened; until then Skip to the board still
  // puts the keyboard on the board's own stop when it is drawn, and anything else says why not.
  if (useBoardStore.getState().commands === null) {
    if (command === "app.region.board" && focusBoard()) return;
    useBoardStore.getState().say(translate("skip.opening"));
    return;
  }
  runSkipCommand({
    commands: () => useBoardStore.getState().commands,
    say: (message) => useBoardStore.getState().say(message),
  }, command);
}

/**
 * The window's three skip links, each running its registered command on the board on screen
 * (#1731): `app.region.board`, `app.region.first_block` and `app.help.shortcuts`.
 */
export function SkipLinks(): ReactNode {
  return (
    <SkipToBoard
      onSkip={() => skipTo("app.region.board")}
      onFirstBlock={() => skipTo("app.region.first_block")}
      onShortcuts={() => skipTo("app.help.shortcuts")}
    />
  );
}

/**
 * What a skip link looks like once the keyboard is on it: a card at the window's start, over the
 * title bar, out of sight until then.
 */
const SKIP_LINK =
  "sr-only focus:not-sr-only focus:absolute focus:top-[var(--space-2)] focus:start-[var(--space-2)] focus:z-[var(--z-overlay)] focus:rounded-xl focus:bg-popover focus:px-[var(--space-3)] focus:py-[var(--space-2)] focus:text-popover-foreground focus:shadow-float focus:outline-none focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-selection focus-visible:ring-inset";

/**
 * One skip link: pressing it runs `onSkip` and never follows the address.
 */
function SkipLink(
  props: {
    readonly attribute: string;
    readonly words: string;
    readonly target: string;
    readonly onSkip: () => void;
  },
): ReactNode {
  return (
    <a
      href={`#${props.target}`}
      {...{ [props.attribute]: "" }}
      className={SKIP_LINK}
      onClick={(event) => {
        event.preventDefault();
        props.onSkip();
      }}
    >
      {props.words}
    </a>
  );
}

/**
 * The region whose first stop already says what it is ("<board name>, board"), so its name is not
 * spoken a second time.
 */
const SELF_NAMED = "board";

/**
 * The skip links (design specification 4.19, #1731), the window's first Tab stops while a board is
 * open, out of sight until the keyboard reaches one: "Skip to the board" puts the keyboard on the
 * board, "Skip to first block" on the first block in reading order, selected, and "Keyboard
 * shortcuts" opens the sheet. A link whose action is not given is not drawn. While a board is open
 * this also starts each region's memory of the part that last held the keyboard, which F6 gives
 * back, and says the name of each region the keyboard comes into, by F6, Tab or a link.
 */
export const SkipToBoard = memo(function SkipToBoard(
  props: {
    readonly onSkip: () => void;
    readonly onFirstBlock?: () => void;
    readonly onShortcuts?: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  // The words are read through a ref, so a language that finishes loading never restarts the
  // listener (which would forget the region the keyboard is in and say its name again).
  const words = useRef(translate);
  words.current = translate;
  useEffect(
    () =>
      watchRegions(document, (region) => {
        const key = regionWordsKey(region);
        if (key === null || region === SELF_NAMED) return;
        useAnnouncementStore.getState().announce(words.current(key), "region");
      }),
    [],
  );
  // The links come in their order, each drawn only when its action is given.
  return (
    <nav aria-label={translate("skip.label")} data-skip-links="">
      <SkipLink
        attribute="data-skip-to-board"
        words={translate("stp.skip")}
        target="board"
        onSkip={props.onSkip}
      />
      {props.onFirstBlock === undefined ? null : (
        <SkipLink
          attribute="data-skip-to-first-block"
          words={translate("skip.firstBlock")}
          target="first-block"
          onSkip={props.onFirstBlock}
        />
      )}
      {props.onShortcuts === undefined ? null : (
        <SkipLink
          attribute="data-skip-to-shortcuts"
          words={translate("skip.shortcuts")}
          target="shortcuts"
          onSkip={props.onShortcuts}
        />
      )}
    </nav>
  );
});
