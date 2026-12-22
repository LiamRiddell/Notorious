/**
 * @module
 * The page's way to the screens its second script carries (`codemirror/screenParts.ts`, #1282):
 * the crash screen and its Details. They are rarely shown, so the first script, held to its
 * budget, does not hold them; the second script is asked for as the app begins (it carries the
 * vault messages every launch needs), so they are in hand before a crash is. Here the page waits
 * for them and hands them the words they say, in the language shown.
 *
 * ```mermaid
 * flowchart LR
 *   HOOK["useScreenParts"] -->|"in hand"| PARTS["CrashScreen, CrashDetails"]
 *   HOOK -->|"loading"| WAIT["undefined: draw nothing yet"]
 *   HOOK -->|"refused"| NONE["null: the caller's plain fallback"]
 *   WORDS["useCrashWords"] --> PARTS
 * ```
 */
import { useEffect, useMemo, useState } from "react";
import { codemirrorLoaded, loadCodemirror } from "./codemirror/host.ts";
import type { ScreenParts } from "./codemirror/hostShape.ts";
import { SECOND_SCRIPT_REFUSALS } from "./codemirror/secondScriptLoader.ts";
import { ignoreExpected } from "@notorious/validation/errors";
import { formatsFor, useTranslate } from "./language.ts";
import type { CrashWords } from "./crashFacts.ts";

/**
 * The screens of the second script: in hand, `undefined` while it loads, or `null` when it
 * could not be had or holds none.
 */
export function useScreenParts(): ScreenParts | null | undefined {
  const [parts, setParts] = useState<ScreenParts | null | undefined>(
    () => codemirrorLoaded()?.screens,
  );
  useEffect(() => {
    if (parts !== undefined) return;
    let live = true;
    loadCodemirror().then(
      (host) => {
        if (live) setParts(host.screens ?? null);
      },
      (error: unknown) => {
        // A second script that could not be had leaves the screens without it.
        ignoreExpected(error, ...SECOND_SCRIPT_REFUSALS);
        if (live) setParts(null);
      },
    );
    return () => {
      live = false;
    };
  }, [parts]);
  return parts;
}

/**
 * The words the crash screens say: the translate function of the language shown, and its way of
 * writing a date and time.
 */
export function useCrashWords(): CrashWords {
  const say = useTranslate();
  return useMemo(
    () => ({ say, dateTime: (time: number) => formatsFor().dateTime(time, "medium", "short") }),
    [say],
  );
}
