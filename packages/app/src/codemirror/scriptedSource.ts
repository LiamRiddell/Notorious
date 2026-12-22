/**
 * @module
 * The page's source of CodeMirror's view and commands (ADR-0167): the second script, brought in
 * on first use through the core's bound function. `tools/bundlePage.ts` maps `source.ts` to this
 * file when it bundles the page, which is how the first script comes to hold no CodeMirror view.
 */
import * as state from "@codemirror/state";
import * as react from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as kit from "@notorious/ui/kit";
import type { CodemirrorSource } from "./host.ts";
import { browserDocument, pagePort } from "./scriptedPort.ts";
import { scriptedCodemirror } from "./secondScriptLoader.ts";

/**
 * The libraries, loaded from the second script the first time they are needed.
 */
export const codemirrorSource: CodemirrorSource = scriptedCodemirror(
  // React, its JSX runtime and the kit go to the screens the second script carries, by the
  // names it asks for them (tools/bundlePage.ts, SHARED_PACKAGES).
  pagePort(globalThis, browserDocument(globalThis.document), state, {
    react,
    "react/jsx-runtime": jsxRuntime,
    "@notorious/ui/kit": kit,
  }),
);
