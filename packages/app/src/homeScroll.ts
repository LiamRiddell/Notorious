/**
 * @module
 * How far Home is scrolled, read only when the watchdog keeps the screen (once a beat) and given
 * back after a reload through the app store's one-shot `homeRestore` (`pageKeepScreen.ts`,
 * ADR-0655). No scroll listener and no store write while Home scrolls, so nothing re-renders
 * during a scroll.
 */
import { type RefObject, useEffect, useRef } from "react";
import { useAppStore } from "./store/appStore.ts";

/**
 * The class of the kit's page body, the element that scrolls on Home.
 */
const PAGE_BODY_CLASS = "nui-page__main";

/**
 * How long a kept offset waits for the boards to grow tall enough, in milliseconds, before Home
 * scrolls as far as it can.
 */
export const HOME_RESTORE_WAIT_MS = 1_500;

/**
 * What a Home root offers to read the page body from: the one thing `readHomeScroll` needs.
 */
export interface HomeRoot {
  querySelector(selector: string): unknown;
}

/**
 * The Home screen now shown, held in a plain variable that nothing subscribes to: scrolling Home
 * touches no store and re-renders nothing (the offset is read only when the watchdog keeps the
 * screen, once a beat).
 */
let shownRoot: HomeRoot | null = null;

/**
 * Registers the Home screen shown, or none (null) when it goes away.
 */
export function setHomeRoot(root: HomeRoot | null): void {
  shownRoot = root;
}

/**
 * How far Home is scrolled now, in whole pixels, read from the page body when asked; 0 when Home
 * is not shown or its page body cannot be read.
 */
export function readHomeScroll(): number {
  const body = shownRoot?.querySelector(`.${PAGE_BODY_CLASS}`);
  const top = typeof body === "object" && body !== null ? Reflect.get(body, "scrollTop") : 0;
  return typeof top === "number" && Number.isFinite(top) ? Math.max(0, Math.round(top)) : 0;
}

/**
 * Opens Home at the offset a reload kept once `contentCount` (the boards and projects shown)
 * lets the page reach it, and registers the root for `readHomeScroll`. Returns the ref to put on
 * the home screen's root.
 */
export function useHomeScroll(contentCount: number): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setHomeRoot(ref.current);
    return () => setHomeRoot(null);
  }, []);
  useEffect(() => {
    const wanted = useAppStore.getState().homeRestore;
    const body = ref.current?.querySelector(`.${PAGE_BODY_CLASS}`);
    if (wanted === null || !(body instanceof HTMLElement)) return;
    const apply = () => {
      useAppStore.getState().takeHomeRestore();
      body.scrollTop = wanted;
    };
    // Boards still arriving leave the page too short: wait a moment for them, then go as far as
    // the page reaches.
    if (body.scrollHeight - body.clientHeight >= wanted) return apply();
    const timer = setTimeout(apply, HOME_RESTORE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [contentCount]);
  return ref;
}
