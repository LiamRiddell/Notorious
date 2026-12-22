/**
 * @module
 * The screens the second script carries (the ADR-0167 addendum of #1282): rarely shown, so the
 * page's first script need not hold them. Today the crash screen and its
 * Details (#1282). Only the second script's entry (`secondScript.ts`) and the direct source
 * (`source.ts`, in tests and Storybook) may import this file; the page reaches a screen through
 * `crashParts.tsx`, and `deno task bundle:size` names the import chain if one reaches the first
 * script again.
 *
 * A screen belongs here when it imports nothing from the app but pure helpers, React and the kit:
 * the second script takes React, its JSX runtime and the kit from the first (`tools/bundlePage.ts`),
 * and a screen that imported shared app code (the translator, a store) would carry a second copy
 * of it. The words a screen says are handed to it.
 *
 * ```mermaid
 * flowchart LR
 *   FIRST["first script: React, the kit"] -->|"handoff.shared"| SECOND["second script"]
 *   SECOND --> PARTS["SCREEN_PARTS: CrashScreen, CrashDetails, CrashReports, RecoveryBanner, RegionCard, RecoveredNotice"]
 *   PARTS -->|"handoff.result.screens"| PAGE["crashParts.tsx draws them"]
 * ```
 */
import { CrashScreen } from "../crashScreen.tsx";
import { CrashDetails } from "../crashDetails.tsx";
import { CrashReports } from "../crashReports.tsx";
import { RecoveryBanner } from "../recoveryBanner.tsx";
import { RecoveredNotice, RegionCard } from "../recoveryParts.tsx";
import { startPageWatch } from "../pageWatchPart.ts";
import { sessionKeptStore } from "../pageKeepPart.ts";
import type { ScreenParts } from "./hostShape.ts";

/**
 * The screens, frozen, as the second script hands them back.
 */
export const SCREEN_PARTS: ScreenParts = Object.freeze({
  CrashScreen,
  CrashDetails,
  CrashReports,
  RecoveryBanner,
  RegionCard,
  RecoveredNotice,
  startPageWatch,
  sessionKeptStore,
});
