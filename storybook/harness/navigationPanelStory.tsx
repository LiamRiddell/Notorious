/// <reference lib="dom" />
/**
 * @module
 * The docked navigation panel (ADR-0462) around the 10,000 block board, as the app lays them out:
 * the app's own `NavigationDock` (the slide, the one layout change, the camera following) over a
 * vault of a thousand projects, with the board at 50% in its card. The panel starts closed. The
 * story publishes `globalThis.notoriousNavigationPanel` for the performance probe
 * (storybook/scripts/panelProbe.ts), which toggles the panel while the board pans, as a person
 * pressing Ctrl+Shift+B would: the page's shortcut dispatcher is the app's, not the harness's, so
 * the probe asks the same store the command asks (`setDocked`).
 */
import { type ReactNode, useEffect, useState } from "react";
import { deviceStorage } from "../../packages/app/src/deviceStorage.ts";
import { NavigationDock } from "../../packages/app/src/navigationDock.tsx";
import { keptOpenText, PANEL_KEY } from "../../packages/app/src/navigationPanelModel.ts";
import { useNavStore } from "../../packages/app/src/navStore.ts";
import { useAppStore } from "../../packages/app/src/store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "../../packages/app/src/types.ts";
import { BoardStory } from "./boardStory.tsx";
import { MAX_GENERATED_BLOCKS } from "./fixtures/baseBoards.ts";

/**
 * How many projects the story's vault holds: the panel draws only a screenful of them.
 */
export const PANEL_STORY_PROJECTS = 1_000;

/**
 * What the probe may ask of the story.
 */
export interface NavigationPanelControl {
  /**
   * Opens the panel when it is closed and closes it when it is open, and answers whether it is
   * open now.
   */
  toggle(): boolean;
  /**
   * Whether the panel is open now.
   */
  isOpen(): boolean;
}

/**
 * The vault the story shows: a thousand projects, each with a board.
 */
function storyTree(): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (let at = 0; at < PANEL_STORY_PROJECTS; at++) {
    const project = `${at + 10}@1`;
    entries.push({
      id: project,
      kind: "project",
      name: `Project ${at}`,
      parent: null,
      index: at,
      documentId: null,
    });
    entries.push({
      id: `${at + 5_000}@1`,
      kind: "board",
      name: `Board ${at}`,
      parent: project,
      index: 0,
      documentId: `doc-${at}`,
    });
  }
  return entries;
}

/**
 * Gives the stores the story's vault and a closed panel, before the first draw: the device keeps
 * the panel closed, so it never starts open and slides shut.
 */
function prepare(): true {
  const app: AppSnapshot = {
    vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\v" },
    entries: storyTree(),
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
    preferences: { launch: "last", theme: "system", language: "auto" },
    agentEndpoint: null,
    version: "0.3.0",
  };
  useAppStore.getState().setApp(app);
  deviceStorage()?.setItem(PANEL_KEY, keptOpenText(false));
  useNavStore.setState({ recent: [], docked: false });
  return true;
}

/**
 * Publishes the control for as long as the story is drawn.
 */
function usePublishedControl(): void {
  useEffect(() => {
    const control: NavigationPanelControl = {
      toggle: () => {
        const open = useNavStore.getState().docked !== true;
        useNavStore.getState().setDocked(open);
        return open;
      },
      isOpen: () => useNavStore.getState().docked === true,
    };
    Reflect.set(globalThis, "notoriousNavigationPanel", control);
    return () => {
      Reflect.deleteProperty(globalThis, "notoriousNavigationPanel");
    };
  }, []);
}

/**
 * The navigation dock around the 10,000 block board at 50%, the panel closed.
 */
export function NavigationPanelOverBoardStory(): ReactNode {
  useState(prepare);
  usePublishedControl();
  return (
    <div
      className="nui-app nui-root"
      style={{ height: "100vh", display: "flex", flexDirection: "column", overflow: "hidden" }}
    >
      <NavigationDock enabled settingsShown={false} onMainMenu={() => {}} onBoardMenu={() => {}}>
        <BoardStory fixture="generated" count={MAX_GENERATED_BLOCKS} zoom={0.5} batched />
      </NavigationDock>
    </div>
  );
}
