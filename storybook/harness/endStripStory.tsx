/// <reference lib="dom" />
/**
 * @module
 * The canvas end strip (agent chat step 3, docs/features/agent-chat.md section 7.6) around the
 * board, as the app lays them out: the app's own `NavigationDock` over the real board harness, with
 * `EndStrip` (`@notorious/canvas`) run on the board card through the page's ports
 * (`boardEndStrip.ts`). The board controller is not in the harness, so the story builds the strip
 * itself, over the harness's scene, and publishes `globalThis.notoriousEndStrip` for the plays and
 * for the performance probe (storybook/scripts/endStripProbe.ts), which docks and undocks while
 * the board pans.
 *
 * Modes: `over-board` is the 10,000 block board at 50% with the strip closed; `docked` has
 * the strip held at `width` from the first frame; `clipped` shows the card as it looks mid dock,
 * its end edge clipped by `width` and the layout not yet changed; `toolbar-open` is the largest
 * board with the context toolbar, the strip held by the story's play (or not held at width 0),
 * which the toolbar's placement is read on.
 */
import { type ReactNode, useEffect, useState } from "react";
import { EndStrip } from "@notorious/canvas";
import { deviceStorage } from "../../packages/app/src/deviceStorage.ts";
import { clipCard, endStripPorts, RESIZE_WAIT_MS } from "../../packages/app/src/boardEndStrip.ts";
import { NavigationDock } from "../../packages/app/src/navigationDock.tsx";
import { keptOpenText, PANEL_KEY } from "../../packages/app/src/navigationPanelModel.ts";
import { useNavStore } from "../../packages/app/src/navStore.ts";
import { windowDockPort } from "../../packages/app/src/windowDock.ts";
import { useAgentChatOff } from "./agentChatOff.ts";
import { BoardStory } from "./boardStory.tsx";
import { MAX_GENERATED_BLOCKS } from "./fixtures/baseBoards.ts";
import { readHarness } from "./harnessState.ts";

/**
 * What a story shows.
 */
export interface EndStripStoryArgs {
  readonly mode: "over-board" | "docked" | "clipped" | "toolbar-open";
  /**
   * The strip's width in pixels; 400 when absent, and 0 leaves it closed in the toolbar stories.
   */
  readonly width?: number;
}

/**
 * The strip's width when a story names none, in pixels.
 */
export const STORY_STRIP_WIDTH = 400;

/**
 * What the plays and the probe may ask of the story.
 */
export interface EndStripControl {
  /**
   * Docks `width` pixels, animated or in one frame; answers whether it was accepted.
   */
  dock(width: number, animate: boolean): boolean;
  /**
   * Gives the strip back; answers whether it was accepted.
   */
  undock(animate: boolean): boolean;
  /**
   * How many times the renderer has been resized.
   */
  resizes(): number;
  /**
   * The width the layout holds now.
   */
  held(): number;
  /**
   * Closes the strip, as a board closing does: what it has not finished is let go.
   */
  close(): void;
}

/**
 * The card the strip clips: the board's, as the page draws it.
 */
export function boardCard(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".nui-workspace[data-surface='board'] > .nui-lifted");
}

/**
 * Answers when the renderer next resizes: when the board's card, whose size the canvas follows,
 * next changes size, or after `RESIZE_WAIT_MS`. The observer is made after the canvas's own, so
 * the canvas has resized by the time this answers, in the same frame.
 */
function nextResize(): Promise<void> {
  return new Promise((resolve) => {
    const card = boardCard();
    if (card === null || typeof ResizeObserver === "undefined") return resolve();
    let first = true;
    const timer = setTimeout(done, RESIZE_WAIT_MS);
    const observer = new ResizeObserver(() => {
      // The first delivery is the observer starting, not a change.
      if (first) return void (first = false);
      done();
    });
    function done(): void {
      clearTimeout(timer);
      observer.disconnect();
      resolve();
    }
    observer.observe(card);
  });
}

/**
 * Makes the control over the harness's scene, once the scene is drawn.
 */
export function makeControl(): EndStripControl | null {
  const harness = readHarness(globalThis);
  if (harness === undefined) return null;
  const scene = harness.scene();
  const strip = new EndStrip(endStripPorts({
    scene: () => scene,
    selection: () => harness.selection(),
    card: boardCard,
    dock: windowDockPort("board.end-strip"),
    whenResized: nextResize,
    rtl: () => document.documentElement.dir === "rtl",
  }));
  return {
    dock: (width, animate) => strip.reserve(width, { animate }),
    undock: (animate) => strip.release({ animate }),
    resizes: () => scene.chat.renderResizes,
    held: () => strip.held,
    close: () => strip.close(),
  };
}

/**
 * Publishes the control while the story is drawn, made when the board has drawn.
 */
function usePublishedControl(args: EndStripStoryArgs): void {
  useEffect(() => {
    let published = false;
    let stopped = false;
    let made: EndStripControl | null = null;
    const wait = setInterval(() => {
      if (published || stopped) return;
      const control = makeControl();
      if (control === null) return;
      published = true;
      made = control;
      clearInterval(wait);
      Reflect.set(globalThis, "notoriousEndStrip", control);
      // The toolbar stories dock in their play, before the board is zoomed in, so the strip is held
      // while the toolbar is read at the same zoom as the story without one.
      if (args.mode === "docked") control.dock(args.width ?? STORY_STRIP_WIDTH, false);
      if (args.mode === "clipped") {
        const card = boardCard();
        if (card !== null) {
          clipCard(
            card,
            args.width ?? STORY_STRIP_WIDTH,
            0,
            document.documentElement.dir === "rtl",
          );
        }
      }
    }, 50);
    return () => {
      stopped = true;
      clearInterval(wait);
      // The window's dock is shared by every story in a page: the strip gives back the room it
      // held, so the next story starts with the full width.
      made?.close();
      Reflect.deleteProperty(globalThis, "notoriousEndStrip");
    };
  }, [args.mode, args.width]);
}

/**
 * The dock closed and the device keeping the navigation panel closed, before the first draw.
 */
function prepare(): true {
  deviceStorage()?.setItem(PANEL_KEY, keptOpenText(false));
  useNavStore.setState({ recent: [], docked: false });
  return true;
}

/**
 * The navigation dock around the board, with the strip run on its card.
 */
export function EndStripStory(args: EndStripStoryArgs): ReactNode {
  useAgentChatOff();
  useState(prepare);
  usePublishedControl(args);
  const toolbar = args.mode === "toolbar-open";
  const large = args.mode === "over-board" || toolbar;
  return (
    <div
      className="nui-app nui-root"
      style={{ height: "100vh", display: "flex", flexDirection: "column", overflow: "hidden" }}
    >
      <NavigationDock enabled settingsShown={false} onMainMenu={() => {}} onBoardMenu={() => {}}>
        {large
          ? (
            <BoardStory
              fixture="generated"
              count={MAX_GENERATED_BLOCKS}
              zoom={toolbar ? 0 : 0.5}
              batched
              {...(toolbar ? { contextUi: true } : {})}
            />
          )
          : <BoardStory fixture="per-kind" count={0} zoom={0} />}
      </NavigationDock>
    </div>
  );
}
