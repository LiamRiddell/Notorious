/**
 * @module
 * The Appearance settings applied to the page: the theme as the root's `data-theme`, Reduce motion
 * handed to the page's motion policy (design specification 5.4, ADR-0412), which marks the root and
 * tells every running surface, so the next motion follows the setting without a reload, and More
 * contrast handed to the contrast policy, which marks the root the same way (#2964).
 */
import { useEffect, useLayoutEffect } from "react";
import {
  type ContrastPolicy,
  contrastPolicy,
  isMoreContrast,
  isReduceMotion,
  type MotionPolicy,
  motionPolicy,
} from "@notorious/ui/motion";

/**
 * Draws the page in the theme chosen in Settings: light or dark, or none set so it follows
 * Windows.
 */
export function useTheme(theme: "system" | "light" | "dark"): void {
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
  }, [theme]);
}

/**
 * Hands the kept Reduce motion setting to `policy`: a value that is missing or not one of its
 * choices follows the system, as the core reads it.
 */
export function applyReduceMotion(kept: unknown, policy: MotionPolicy = motionPolicy): void {
  policy.choose(isReduceMotion(kept) ? kept : "system");
}

/**
 * Keeps the page's motion policy on the Reduce motion setting chosen in Settings.
 */
export function useReduceMotion(kept: unknown): void {
  useEffect(() => applyReduceMotion(kept), [kept]);
}

/**
 * Hands the kept More contrast setting to `policy`: a value that is missing or not one of its
 * choices reads as off, which still follows the system's own request.
 */
export function applyMoreContrast(kept: unknown, policy: ContrastPolicy = contrastPolicy): void {
  policy.choose(isMoreContrast(kept) ? kept : "off");
}

/**
 * Keeps the page's contrast policy on the More contrast setting chosen in Settings or the main
 * menu, so the borders, secondary text and focus rings follow it without a reload (#2964).
 */
export function useMoreContrast(kept: unknown): void {
  // Before the browser paints the render that first has the setting, so a device that kept it on
  // never shows a frame without it.
  useLayoutEffect(() => applyMoreContrast(kept), [kept]);
}
