/**
 * @module
 * The direct source of CodeMirror's view and commands, the editor parts built on them and the
 * screens the second script carries: a plain import, for tests and Storybook,
 * where there is one script and nothing to wait for. The page's bundle replaces this file with
 * `scriptedSource.ts` (tools/bundlePage.ts), so the page's first script never reaches the
 * libraries imported here.
 */
import * as commands from "@codemirror/commands";
import * as view from "@codemirror/view";
import type { CodemirrorHost, CodemirrorSource } from "./host.ts";
import { EDITOR_PARTS } from "./editorParts.ts";
import { SCREEN_PARTS } from "./screenParts.ts";

const HOST: CodemirrorHost = Object.freeze({
  view,
  commands,
  parts: EDITOR_PARTS,
  screens: SCREEN_PARTS,
});

/**
 * The libraries, in hand from the start.
 */
export const codemirrorSource: CodemirrorSource = Object.freeze({
  loaded: () => HOST,
  load: () => Promise.resolve(HOST),
});
