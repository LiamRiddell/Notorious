/**
 * @module
 * What a board's menu and keys do on Home that asks the app to change the vault: Star and Move to
 * project, and the two board commands, Open in a new window (#3035) and Copy board link (#3036),
 * where the app can do them, and where the keyboard goes when Delete removes a board (#1732): a board
 * that is removed is held inert while it fades out, so the keyboard would fall to the page; it goes
 * to the neighbor board instead, but only once the removal is done, so a refused removal leaves
 * the keyboard on the board it is on.
 */
import { useRef } from "react";
import { neighborControl } from "./entryContextMenu.ts";
import { sayRefusal } from "./navigation.ts";
import { copyText, pageClipboard } from "./clipboardText.ts";
import { translate } from "./language.ts";
import { useNavStore } from "./navStore.ts";
import type { EntryHandlers, HomeActions } from "./vaultHome/homeHelpers.ts";
import type { TreeEntry } from "./types.ts";

/**
 * Star and Move to project for the board menu, where the app can do them. A refusal is said as
 * the notice, never dropped.
 */
export function boardActions(
  actions: Pick<HomeActions, "setStar" | "move">,
  projects: readonly TreeEntry[],
): Pick<EntryHandlers, "star" | "move" | "projects"> {
  const { setStar, move } = actions;
  return {
    ...(setStar === undefined ? {} : {
      star: (picked: TreeEntry) =>
        void setStar(picked.id, picked.starred !== true).catch(sayRefusal),
    }),
    ...(move === undefined ? {} : {
      move: (picked: TreeEntry, parent: string | null) =>
        void move(picked.id, parent).catch(sayRefusal),
      projects,
    }),
  };
}

/**
 * Open in a new window and Copy board link for the board menu, where the app can do them. The
 * commands are checked by the core; a refusal is said as the notice, never dropped. A vault
 * shows in one window at a time (ADR-0271), so a board of this vault opens in this window and
 * the person is told so. The link is written to the clipboard once the core has answered it, and
 * a clipboard that refuses is said, never a link claimed as copied.
 */
export function boardCommandHandlers(
  actions: Pick<HomeActions, "openBoardInWindow" | "copyBoardLink">,
  clipboard: Parameters<typeof copyText>[0] = pageClipboard(),
): Pick<EntryHandlers, "openInWindow" | "copyLink"> {
  const { openBoardInWindow, copyBoardLink } = actions;
  const say = (notice: string) => useNavStore.getState().setNotice(notice);
  return {
    // The core allows the board first; only then is the person told it opened in this window.
    ...(openBoardInWindow === undefined ? {} : {
      openInWindow: (picked: TreeEntry) =>
        void openBoardInWindow(picked).then(
          () => say(translate("home.menu.openedHere")),
          sayRefusal,
        ),
    }),
    // The link is claimed as copied only once the clipboard took it.
    ...(copyBoardLink === undefined ? {} : {
      copyLink: (picked: TreeEntry) =>
        void copyBoardLink(picked).then(
          async (link) =>
            say(
              translate(
                await copyText(clipboard, link) === "copied"
                  ? "home.link.copied"
                  : "home.link.notCopied",
              ),
            ),
          sayRefusal,
        ),
    }),
  };
}

/**
 * What the hook answers: `arm` names the target of a Delete that was accepted (null for any other
 * key or a Delete nothing ran for), and `done` and `refused` wrap the two handlers of the removal's
 * promise.
 */
export interface DeleteHandOver {
  /**
   * Remembers the neighbor control of `target`, or forgets any when `target` is null.
   */
  arm(target: unknown): void;
  /**
   * Wraps the handler of a removal that was done: it runs, then the keyboard goes to the neighbor if
   * that control is still on the page.
   */
  done<Value>(handler: (value: Value) => void): (value: Value) => void;
  /**
   * Wraps the handler of a refused removal: the keyboard stays where it is, then the handler runs.
   */
  refused(handler: (refusal: unknown) => void): (refusal: unknown) => void;
}

/**
 * The hand over of the keyboard after a Delete on a board.
 */
export function useDeleteHandOver(): DeleteHandOver {
  const next = useRef<HTMLElement | null>(null);
  return {
    arm: (target) => {
      next.current = target === null ? null : neighborControl(target);
    },
    done: (handler) => (value) => {
      handler(value);
      const control = next.current;
      next.current = null;
      if (control?.isConnected === true) control.focus();
    },
    refused: (handler) => (refusal) => {
      next.current = null;
      handler(refusal);
    },
  };
}
