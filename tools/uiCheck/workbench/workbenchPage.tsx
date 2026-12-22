/// <reference lib="dom" />
/**
 * @module
 * The workbench page: draws one state of a surface alone, the way a story draws it, so the check can
 * run on a component in seconds without a Storybook build. The address names the state, the theme
 * and the language (`?state=Rest&theme=light&language=ar-XB`); the page sets the root's theme, its
 * `lang` and `dir`, renders the state into a padded stage, waits for the fonts and two frames and
 * then sets `__workbenchReady`, which the check waits for. It lists the state names in `__workbenchStates`.
 */
import { type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@notorious/ui/kit";
import { markKeyPresses } from "@notorious/ui";

/**
 * The states of a surface: a name and a function that draws it.
 */
export type SurfaceStates = Readonly<Record<string, () => ReactNode>>;

/**
 * Draws the state the address names and marks the page ready.
 */
export function startWorkbench(states: SurfaceStates): void {
  const query = new URLSearchParams(location.search);
  const language = query.get("language") ?? "en";
  const theme = query.get("theme") === "dark" ? "dark" : "light";
  Reflect.set(globalThis, "__workbenchLanguage", language);
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.setAttribute("lang", language);
  document.documentElement.setAttribute("dir", language === "ar-XB" ? "rtl" : "ltr");
  markKeyPresses(document);
  Reflect.set(globalThis, "__workbenchStates", Object.keys(states));
  const name = query.get("state") ?? "";
  const draw = states[name];
  const host = document.getElementById("stage");
  if (host === null) return;
  const root = createRoot(host);
  root.render(draw === undefined ? <p>No state named {name}</p> : draw());
  void settle();
}

/**
 * Waits for the fonts and two frames, then marks the page ready.
 */
async function settle(): Promise<void> {
  await document.fonts.ready;
  for (let frame = 0; frame < 3; frame++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  Reflect.set(globalThis, "__workbenchReady", true);
}
