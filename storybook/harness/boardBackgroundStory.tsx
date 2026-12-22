/// <reference lib="dom" />
/**
 * @module
 * The board's background (#222, ADR-0254) on its own: the app's title bar with its board menu,
 * its main menu and its arrows' menus over a board area drawn as the board draws a ground (`paintGround`), holding a text block and a
 * note. The menu's Board, Background color rows run `board.background.set` through the story's
 * stand-in for the board, which keeps the name in a saved copy (the board's file), the way the
 * undo steps of the person's own changes, and tells the board store as the controller does.
 * "Reload" opens the board again from the saved copy, and Ctrl+Z undoes the last choice.
 */
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { BoardBackgroundName } from "@notorious/protocol";
import { isBoardBackgroundKey } from "@notorious/ui";
import { Nui } from "@notorious/ui/kit";
import {
  BOARD_GROUND_CSS,
  groundLook,
  paintGround,
} from "../../packages/app/src/boardBackground.ts";
import { type BoardMenuDoers, useBoardMenu } from "../../packages/app/src/boardMenuWiring.ts";
import { pageTheme } from "../../packages/app/src/screenTheme.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { AppTitleBar } from "../../packages/app/src/titleBar.tsx";
import { BoardIslandBox } from "../../packages/app/src/boardIsland.tsx";
import type { PageCall } from "../../packages/app/src/toolSlots.ts";
import { StoryMainMenu } from "./chromeStory.tsx";

/**
 * The background story's arguments.
 */
export interface BoardBackgroundArgs {
  /**
   * The background the board opens with, or null for the theme's own ground.
   */
  readonly background: BoardBackgroundName | null;
  /**
   * The board menu's submenus drawn open when it first opens, as its `open` path.
   */
  readonly menuPath: string;
}

/**
 * The board's saved copy and its undo steps: what the file holds, and the names before each
 * change, newest last.
 */
export const BACKGROUND_BOARD: {
  saved: BoardBackgroundName | null;
  undo: (BoardBackgroundName | null)[];
  commands: string[];
} = { saved: null, undo: [], commands: [] };

/**
 * The board the title bar names.
 */
const BOARD = Object.freeze({
  id: "board-trip",
  name: "Trip budget",
  project: "Japan trip 2027",
});

/**
 * Nothing to do: a title bar action the story does not follow.
 */
const NOTHING = (): void => {};

/**
 * Reads a name a command carries, or undefined for anything that is no name or null.
 */
function nameOf(input: unknown): BoardBackgroundName | null | undefined {
  const name: unknown = typeof input === "object" && input !== null
    ? Reflect.get(input, "name")
    : undefined;
  if (name === null) return null;
  return isBoardBackgroundKey(name) ? name : undefined;
}

/**
 * Sets the background as `board.background.set` does: kept in the saved copy, the name before it
 * kept to undo, and the board store told; nothing is kept when the name is the one set already.
 */
function setBackground(name: BoardBackgroundName | null): void {
  if (name === BACKGROUND_BOARD.saved) return;
  BACKGROUND_BOARD.undo.push(BACKGROUND_BOARD.saved);
  BACKGROUND_BOARD.saved = name;
  useBoardStore.getState().setBackground(name);
}

/**
 * Takes the last change back, as `board.history.undo` does.
 */
function undo(): void {
  if (BACKGROUND_BOARD.undo.length === 0) return;
  const before = BACKGROUND_BOARD.undo.pop() ?? null;
  BACKGROUND_BOARD.saved = before;
  useBoardStore.getState().setBackground(before);
}

/**
 * Runs a command the board menu asks for.
 */
function run(call: PageCall): void {
  BACKGROUND_BOARD.commands.push(call.command);
  if (call.command === "board.background.set") {
    const name = nameOf(call.input);
    if (name !== undefined) setBackground(name);
  } else if (call.command === "board.history.undo") undo();
}

/**
 * The board area: drawn on its saved background, as the controller draws the host.
 */
function BoardArea(): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  const background = useBoardStore((state) => state.background);
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    const look = groundLook(background, pageTheme());
    paintGround(element, look, look === null ? null : background);
  }, [background]);
  return (
    <div
      ref={host}
      className="nui-canvas relative flex-1"
      role="region"
      aria-label="Trip budget"
      data-board-area=""
      style={{ minHeight: 360 }}
    >
      <style>{BOARD_GROUND_CSS}</style>
      <div className="absolute" style={{ left: 48, top: 40 }}>
        <Nui.TextBlock>Plan the Kyoto days</Nui.TextBlock>
      </div>
      <div
        className="absolute rounded-md border bg-card p-3 text-card-foreground"
        style={{ left: 48, top: 120, width: 220 }}
        data-sample-card=""
      >
        Flights booked
      </div>
    </div>
  );
}

/**
 * The title bar over the board area, wired as the app wires it.
 */
function StoryTitleBar(props: { readonly menuPath: string }): ReactNode {
  const doers = useMemo((): BoardMenuDoers => ({
    page: run,
    core: NOTHING,
    rename: NOTHING,
    duplicate: NOTHING,
    details: NOTHING,
    reveal: NOTHING,
    remove: NOTHING,
  }), []);
  const menu = useBoardMenu("system", doers);
  const [pathShown, setPathShown] = useState(props.menuPath !== "");
  const openMenu = (open: boolean) => {
    if (!open) setPathShown(false);
    menu.setOpen(open);
  };
  // The main menu and the arrows' menus open as on a board, so every menu button the bar draws
  // opens a menu by keyboard (#1244); what their rows ask is not followed.
  const [mainMenu, setMainMenu] = useState(false);
  return (
    <>
      <AppTitleBar
        vault
        actions={{ mainMenu: () => setMainMenu(true), search: NOTHING }}
      />
      <div className="relative h-16">
        <div className="absolute start-2 top-2">
          <BoardIslandBox
            state={{
              board: BOARD,
              vault: "My vault",
              working: false,
              renaming: false,
              menu: {
                open: menu.open,
                items: menu.items,
                ...(pathShown ? { path: props.menuPath } : {}),
              },
              back: null,
              actions: {
                goTo: NOTHING,
                go: NOTHING,
                boardMenu: openMenu,
                boardCommand: menu.choose,
                commitRename: NOTHING,
                cancelRename: NOTHING,
                mainMenu: () => setMainMenu(true),
              },
            }}
          />
        </div>
      </div>
      {!mainMenu ? null : <StoryMainMenu onClose={() => setMainMenu(false)} />}
    </>
  );
}

/**
 * The story: a board opened on `args.background`, which Reload opens again from the saved copy,
 * and Ctrl+Z undoes.
 */
export function BoardBackgroundStory(args: BoardBackgroundArgs): ReactNode {
  const [opened, setOpened] = useState(0);
  useMemo(() => {
    // A fresh story starts with the board holding the background it names and nothing to undo.
    BACKGROUND_BOARD.saved = args.background;
    BACKGROUND_BOARD.undo = [];
    BACKGROUND_BOARD.commands = [];
    useBoardStore.getState().setBackground(args.background);
  }, [args.background]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        run({ command: "board.history.undo", input: {} });
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="flex h-screen w-full flex-col" data-background-story="">
      <StoryTitleBar menuPath={args.menuPath} />
      <div className="flex items-center gap-2 p-2">
        <button
          type="button"
          id="background-reload"
          className="rounded border px-2 py-1"
          onClick={() => {
            // The board opened again reads its background from the saved copy.
            useBoardStore.getState().setBackground(null);
            useBoardStore.getState().setBackground(BACKGROUND_BOARD.saved);
            setOpened((count) => count + 1);
          }}
        >
          Reload
        </button>
        <span data-opened={opened}>Opened {opened + 1} time(s)</span>
      </div>
      <BoardArea key={opened} />
    </div>
  );
}
