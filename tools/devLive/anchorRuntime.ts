/**
 * @module
 * The JSX runtime the development page is built with when the dev feedback tool is on
 * (docs/architecture/dev-feedback.md, Element anchoring). esbuild's `jsxDev` mode passes every JSX
 * element the place it was written (file, line and column) to `jsxDEV`, which React 19 no longer
 * keeps on a fiber. This wrapper calls React's own runtime and puts that place on every host
 * element (`<div>`, `<button>`, never a component) as `data-nv-src="file:line:column"`, so the
 * overlay can tell the agent the file and line of the element a person picked. It is built only
 * by `anchorPlugin`, never into `deno task bundle`, Storybook or any shipped build.
 */
import type { ElementType } from "react";
import { ANCHOR_ATTRIBUTE, anchorOf } from "./anchorPlace.ts";
import * as development from "react/jsx-dev-runtime";
import * as production from "react/jsx-runtime";

/**
 * The fragment of React's runtime, unchanged.
 */
export const Fragment = development.Fragment;

/**
 * React's `jsxDEV`, with the place of a host element added to its props. A prop the author wrote
 * under the same name is kept. When React's development runtime is not the one bundled, the
 * production one answers, with no place to add.
 */
export function jsxDEV(
  type: ElementType,
  props: Record<string, unknown>,
  key: string | undefined,
  isStatic: boolean,
  source: Parameters<typeof development.jsxDEV>[4],
  self: Parameters<typeof development.jsxDEV>[5],
): unknown {
  const anchor = typeof type === "string" ? anchorOf(source) : null;
  const anchored = anchor === null || Object.hasOwn(props, ANCHOR_ATTRIBUTE)
    ? props
    : { ...props, [ANCHOR_ATTRIBUTE]: anchor };
  // React's production build of the dev runtime has no `jsxDEV`; the plain runtime answers then.
  if (typeof development.jsxDEV === "function") {
    return development.jsxDEV(type, anchored, key, isStatic, source, self);
  }
  return isStatic ? production.jsxs(type, anchored, key) : production.jsx(type, anchored, key);
}
