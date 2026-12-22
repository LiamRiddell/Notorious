/// <reference lib="dom" />
/**
 * @module
 * The window as the app lays it out, around each screen with a vault (Board, Home, Settings), with
 * a window layer over it or none (agent chat step 2): the app's own title bar, `NavigationDock`
 * with its end strip, the screen in its region boundary and the plugin layers host
 * (`WindowLayersView`), so a story checks what the window does with a layer absent, present and
 * empty, present and holding the end strip, and present and throwing. The layer here is the
 * stand-in a plugin's would be: it draws what the story says and nothing of the chat.
 */
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { SIZE } from "@notorious/ui";
import { InvalidOperationError } from "@notorious/validation/errors";
import { NO_AGENT_KEYS } from "../../packages/app/src/agentKeyActions.ts";
import { NavigationDock } from "../../packages/app/src/navigationDock.tsx";
import {
  titleBarItemsView,
  type WindowLayerEntry,
  WindowLayersView,
} from "../../packages/app/src/plugins/pluginWindowLayers.tsx";
import type { WindowLayerProps } from "../../packages/app/src/plugins/pagePlugin.ts";
import { RegionBoundary } from "../../packages/app/src/regionBoundary.tsx";
import { useWindowDockRoom } from "../../packages/app/src/windowDock.ts";
import { useScreenFrame, useScreenFrameStore } from "../../packages/app/src/screenFrame.ts";
import { SettingsScreen } from "../../packages/app/src/settingsScreen.tsx";
import { AppTitleBar } from "../../packages/app/src/titleBar.tsx";
import type { AppSnapshot } from "../../packages/app/src/types.ts";
import { VaultHome } from "../../packages/app/src/vaultHome/vaultHome.tsx";
import { useAgentChatOff } from "./agentChatOff.ts";
import { BoardHarness } from "./boardHarness/boardHarness.tsx";
import { smallBoard } from "./fixtures/baseBoards.ts";

/**
 * What a window layer story draws.
 */
export interface WindowLayersArgs {
  /**
   * The screen under the layer.
   */
  readonly screen: "board" | "home" | "settings";
  /**
   * `absent`: the plugin is off and nothing is drawn. `empty`: a layer that draws nothing a person
   * sees. `dock`: a layer that holds the end strip and draws a column in it. `throws`: a layer
   * that throws as it draws. `flaky`: a layer that holds the strip and has a button that makes it
   * throw, so Try again can be pressed on a layer that was drawn.
   */
  readonly layer: "absent" | "empty" | "dock" | "throws" | "flaky";
  /**
   * Buttons in the title bar before Search: none, one, six (the window draws four) or one that
   * throws as it draws.
   */
  readonly titleItems?: "none" | "one" | "many" | "throws";
  /**
   * The window's width in pixels, for the narrow stories; the page's width when absent.
   */
  readonly width?: number;
}

const NOTHING = () => {};

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system", language: "auto" },
  agentEndpoint: null,
  version: "0.3.0",
};

/**
 * A layer that draws nothing a person sees, as the chat does with no chat to show; it marks
 * itself and what frame it was given, so a play can read both.
 */
function EmptyLayer(props: WindowLayerProps): ReactNode {
  return (
    <div
      data-window-layer="empty"
      hidden
      data-frame={props.frame === null ? "none" : props.frame.board}
      aria-hidden="true"
    />
  );
}

/**
 * A layer that reserves the end strip and draws a column in it, the window's full height at the
 * window's end with the title bar beside it (ADR-0631), at the width of the board's own side panel.
 */
function DockLayer(props: WindowLayerProps): ReactNode {
  const { dock } = props;
  const width = SIZE["inspector-width"];
  const { room } = props;
  useEffect(() => {
    dock.reserve(width);
  }, [dock, width, room]);
  return (
    <aside
      data-window-layer="dock"
      data-frame-width={props.frame === null ? "none" : String(props.frame.canvas.w)}
      aria-label="Docked column"
      className="fixed bg-card text-foreground"
      style={{
        insetBlock: 0,
        insetInlineEnd: 0,
        width,
        padding: "var(--space-4)",
      }}
    >
      Docked column
    </aside>
  );
}

/**
 * A layer that holds the strip with a button inside it that makes the layer throw as it draws, so
 * a play can press it with the keyboard inside the layer, then press Try again.
 */
function FlakyLayer(props: WindowLayerProps): ReactNode {
  const [broken, setBroken] = useState(false);
  const { dock } = props;
  useEffect(() => {
    dock.reserve(SIZE["inspector-width"]);
  }, [dock]);
  if (broken) {
    throw new InvalidOperationError({ message: "The flaky layer broke.", part: "page" });
  }
  return (
    <aside
      data-window-layer="flaky"
      aria-label="Docked column"
      className="fixed bg-card text-foreground"
      style={{
        insetBlock: 0,
        insetInlineEnd: 0,
        width: SIZE["inspector-width"],
        padding: "var(--space-4)",
      }}
    >
      <button type="button" data-break="" onClick={() => setBroken(true)}>Break the layer</button>
    </aside>
  );
}

/**
 * A title bar button for the stories.
 */
function StoryButton(): ReactNode {
  return (
    <Nui.Button
      variant="ghost"
      icon="sparkles"
      aria-label="Story button"
      data-story-title-item=""
    />
  );
}

/**
 * A title bar button that throws as it draws.
 */
function ThrowingButton(): ReactNode {
  throw new InvalidOperationError({
    message: "The story's button broke on purpose.",
    part: "page",
  });
}

/**
 * The title bar's buttons for the story, or undefined for none, as the bar is given them.
 */
function itemsFor(items: WindowLayersArgs["titleItems"]): ReactNode | undefined {
  if (items === undefined || items === "none") return undefined;
  const parts = items === "one"
    ? [StoryButton]
    : items === "many"
    ? [StoryButton, StoryButton, StoryButton, StoryButton, StoryButton, StoryButton]
    : [StoryButton, ThrowingButton];
  return titleBarItemsView(
    parts.map((Item, at) => ({
      key: `plugin.story.titlebar.${at}`,
      plugin: "story",
      Item,
    })),
  );
}

/**
 * A layer that throws as it draws, as a layer with a fault does.
 */
function ThrowingLayer(): ReactNode {
  throw new InvalidOperationError({
    message: "The story's layer broke on purpose.",
    part: "page",
  });
}

/**
 * The layers a story draws, by its argument.
 */
function entriesFor(layer: WindowLayersArgs["layer"]): readonly WindowLayerEntry[] {
  const make = (Layer: WindowLayerEntry["Layer"]): WindowLayerEntry[] => [{
    key: `story.window.${layer}`,
    plugin: "story",
    Layer,
  }];
  if (layer === "empty") return make(EmptyLayer);
  if (layer === "dock") return make(DockLayer);
  if (layer === "throws") return make(ThrowingLayer);
  if (layer === "flaky") return make(FlakyLayer);
  return [];
}

/**
 * The screen the story shows.
 */
function ScreenUnder(props: { readonly screen: WindowLayersArgs["screen"] }): ReactNode {
  const board = useMemo(() => smallBoard(), []);
  if (props.screen === "settings") {
    return (
      <SettingsScreen
        app={APP}
        section="general"
        actions={{
          setPreference: NOTHING,
          agentKeys: NO_AGENT_KEYS,
          forgetVault: NOTHING,
          setRetention: () => Promise.resolve(),
          choose: NOTHING,
          back: NOTHING,
        }}
      />
    );
  }
  if (props.screen === "home") {
    return (
      <VaultHome
        app={APP}
        actions={{
          createProject: () => Promise.resolve(null),
          trySample: () => Promise.resolve(null),
          createBoard: () => Promise.resolve(),
          rename: () => Promise.resolve(),
          remove: () => Promise.resolve(null),
          restore: () => Promise.resolve(),
          openBoard: NOTHING,
          closeVault: NOTHING,
        }}
      />
    );
  }
  return <BoardHarness board={board} label="Trip planning" chrome contextUi />;
}

/**
 * The window: the title bar, the screen beside the end strip, and the plugin layers over both.
 */
export function WindowLayersStory(args: WindowLayersArgs): ReactNode {
  useAgentChatOff();
  const frame = useScreenFrame();
  const room = useWindowDockRoom();
  const entries = useMemo(() => entriesFor(args.layer), [args.layer]);
  const items = useMemo(() => itemsFor(args.titleItems), [args.titleItems]);
  // As the window's host does, tell the boards a layer is drawn so they publish their frame.
  useEffect(() => {
    useScreenFrameStore.getState().want(entries.length > 0);
    return () => useScreenFrameStore.getState().want(false);
  }, [entries]);
  return (
    <div
      className="nui-app nui-root h-screen"
      style={args.width === undefined ? {} : { width: args.width }}
    >
      <AppTitleBar vault actions={{ search: NOTHING }} items={items} />
      <NavigationDock
        enabled={false}
        settingsShown={false}
        onMainMenu={NOTHING}
        onBoardMenu={NOTHING}
      >
        <RegionBoundary key={args.screen} region="screen">
          <ScreenUnder screen={args.screen} />
        </RegionBoundary>
      </NavigationDock>
      <WindowLayersView entries={entries} frame={frame} room={room} />
    </div>
  );
}
