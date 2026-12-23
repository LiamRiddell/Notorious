/**
 * @module
 * A story window of a height other than the page's, for the parts that place themselves by the
 * window's size (the chat's ask bar reads `innerHeight`). The story page is a fixed size, so this
 * sets the height the parts read, tells them it was resized, and puts both back when the story
 * ends.
 */
import type { PluginId } from "@notorious/plugins";
import { type ReactNode, useLayoutEffect } from "react";
import { PAGE_PLUGINS } from "../../packages/app/src/pagePlugins.ts";

/**
 * Draws `children` in a window `height` pixels tall: the board harness and the chat story read the
 * `--story-height` property, and `innerHeight` answers `height` while this is drawn.
 */
export function ShortWindow(
  props: {
    readonly height: number;
    /**
     * Plugins turned off while this is drawn, as the build a person installs has them (the
     * unreleased blocks are off there); each goes back to the state it had.
     */
    readonly pluginsOff?: readonly PluginId[];
    readonly children: ReactNode;
  },
): ReactNode {
  useLayoutEffect(() => {
    const kept = (props.pluginsOff ?? []).map((id) => [id, PAGE_PLUGINS.isEnabled(id)] as const);
    for (const [id] of kept) PAGE_PLUGINS.set(id, false);
    return () => {
      for (const [id, was] of kept) PAGE_PLUGINS.set(id, was);
    };
  }, [props.pluginsOff]);
  useLayoutEffect(() => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "innerHeight");
    Object.defineProperty(globalThis, "innerHeight", {
      configurable: true,
      get: () => props.height,
    });
    globalThis.dispatchEvent(new Event("resize"));
    return () => {
      if (original !== undefined) Object.defineProperty(globalThis, "innerHeight", original);
      else Reflect.deleteProperty(globalThis, "innerHeight");
      globalThis.dispatchEvent(new Event("resize"));
    };
  }, [props.height]);
  return (
    <div
      style={{ height: props.height, overflow: "hidden" }}
      ref={(element) => element?.style.setProperty("--story-height", `${props.height}px`)}
    >
      {props.children}
    </div>
  );
}
