/**
 * @module
 * The shape of what the second script hands back (ADR-0167): the libraries, the editor parts
 * (`editorParts.ts`, #1174) by type and by name, and the messages. It is its own small file so the
 * loader in the first script, and the tools that run the built script, can check a hand-over
 * without importing a part, which would bring CodeMirror's view into the first script (and code
 * that needs the page's DOM into a tool). The parts' types are written here, and each part is held
 * to them where `editorParts.ts` lists it. `host.ts` re-exports the types.
 */
import type * as commands from "@codemirror/commands";
import type { Extension } from "@codemirror/state";
import type * as view from "@codemirror/view";
import type { SliceMessages } from "../messages/lazyHost.ts";
import type { AskWords } from "../blocks/note/suggestWords.ts";
import type { CrashScreenProps } from "../crashScreen.tsx";
import type { CrashDetailsProps } from "../crashDetails.tsx";
import type { CrashReportsProps } from "../crashReports.tsx";
import type { RecoveryBannerProps } from "../recoveryBanner.tsx";
import type { RegionCardProps } from "../recoveryParts.tsx";
import type { CrashWords } from "../crashFacts.ts";
import type { PageWatch, WatchOptions } from "../pageWatchPart.ts";
import type { KeptStore } from "../pageKeepPart.ts";
import type { ReactNode } from "react";

/**
 * The editor parts the second script carries (`editorParts.ts`, #1174): extensions that are
 * nothing but CodeMirror, used only once a field is open.
 */
export interface EditorParts {
  /**
   * The extension that draws every hidden character of a field as a named marker (ADR-0121).
   */
  readonly hiddenCharacterMarkers: () => Extension;
  /**
   * The note's word suggestions as an extension, asking with the function it is given (ADR-0161).
   */
  readonly noteSuggestions: (ask: AskWords) => Extension;
}

/**
 * The names of the editor parts, which the loader checks are all functions before it takes a
 * script's hand-over.
 */
export const EDITOR_PART_NAMES: readonly (keyof EditorParts)[] = Object.freeze([
  "hiddenCharacterMarkers",
  "noteSuggestions",
]);

/**
 * The screens the second script carries (`screenParts.ts`, the ADR-0167 addendum of #1282):
 * rarely shown, drawn with the first script's React and kit, so the first script need not hold
 * them. Today the crash screen and its Details (#1282), Settings' Crash reports row (#1272),
 * the banner of a recovery the person need not act on (#1273), and the watchdog's region card
 * and recovered banner (#1275).
 */
export interface ScreenParts {
  readonly CrashScreen: (props: CrashScreenProps) => ReactNode;
  readonly CrashDetails: (props: CrashDetailsProps) => ReactNode;
  readonly CrashReports: (props: CrashReportsProps) => ReactNode;
  readonly RecoveryBanner: (props: RecoveryBannerProps) => ReactNode;
  /**
   * The card a broken region is replaced with, and the banner after the page recovered (#1275).
   */
  readonly RegionCard: (props: RegionCardProps) => ReactNode;
  readonly RecoveredNotice: (props: { readonly words: CrashWords }) => ReactNode;
  /**
   * Starts the page's watchdog (#1275), which the first script holds failures for until then.
   */
  readonly startPageWatch: (options: WatchOptions) => PageWatch;
  /**
   * The window's session storage, where the watchdog keeps the view a reload opens with.
   */
  readonly sessionKeptStore: (scope: unknown, key?: string) => KeptStore | null;
}

/**
 * The names of the screens, which the loader checks are all functions before it takes them.
 */
export const SCREEN_PART_NAMES: readonly (keyof ScreenParts)[] = Object.freeze([
  "CrashScreen",
  "CrashDetails",
  "CrashReports",
  "RecoveryBanner",
  "RegionCard",
  "RecoveredNotice",
  "startPageWatch",
  "sessionKeptStore",
]);

/**
 * What the second script carries: CodeMirror's libraries, the editor parts built on them, and the
 * English messages of the screens that are rarely open, by slice (ADR-0275). A script that holds
 * no messages hands back none.
 */
export interface CodemirrorHost {
  readonly view: typeof view;
  readonly commands: typeof commands;
  readonly parts: EditorParts;
  /**
   * The screens it carries; absent from a script that holds none.
   */
  readonly screens?: ScreenParts | undefined;
  readonly messages?: Readonly<Record<string, SliceMessages>>;
  /**
   * The English words of the plugin packages the app composes, by plugin (ADR-0401); absent from
   * a script that holds none.
   */
  readonly pluginWords?: Readonly<Record<string, SliceMessages>>;
}

/**
 * Where the libraries come from: `loaded` answers them at once when they are in hand, `load`
 * brings them in. A source never rejects with anything but an Error that says why.
 */
export interface CodemirrorSource {
  loaded(): CodemirrorHost | undefined;
  load(): Promise<CodemirrorHost>;
}
