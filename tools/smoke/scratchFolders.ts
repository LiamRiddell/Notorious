/**
 * @module
 * The scratch folders the everyday run on the built Windows app (#1379) starts the app in, and
 * the check that keeps it away from a person's own data. The app reads its data folder from
 * APPDATA, its default vault place from USERPROFILE and its error log from USERPROFILE or HOME;
 * WebView2 and Windows write under USERPROFILE and LOCALAPPDATA; the webview keeps its profile
 * where WEBVIEW2_USER_DATA_FOLDER says. Every one of them is pointed inside one scratch folder,
 * laid out as a Windows profile is, so nothing the run does reaches the person's own vaults,
 * app state or browser profile.
 *
 * WebView2 starts its DevTools server only when the profile already holds `AppData\Local`:
 * started on an empty USERPROFILE it takes `--remote-debugging-port` and never listens (seen
 * every time on WebView2 156 while building this run). Windows' save dialog reads the profile's
 * Desktop through USERPROFILE for its navigation pane and stops on "Location is not available"
 * when there is none (#1414). The layout makes those folders first.
 *
 * ```mermaid
 * flowchart LR
 *   Root[scratch folder] --> Home[home: USERPROFILE and HOME]
 *   Home --> Roaming[AppData\Roaming: APPDATA]
 *   Home --> Local[AppData\Local: LOCALAPPDATA]
 *   Local --> Temp[Temp: TMP and TEMP]
 *   Home --> Vaults[Documents\Notorious\Runs: the run's vault]
 *   Home --> Exports[Documents\Exports: the pictures the run saves]
 *   Home --> Desktop[Desktop: for the save dialog]
 *   Root --> Webview[webview: WEBVIEW2_USER_DATA_FOLDER]
 * ```
 */
import { isAbsolute, join, normalize, parse } from "@std/path/windows";

/**
 * The longest scratch folder accepted, short of Windows' 260 character path limit with room
 * for the deepest file the app and the webview write under it.
 */
export const MAX_SCRATCH_LENGTH = 160;

/**
 * The variable WebView2 reads the browser's extra arguments from. The run asks for a DevTools
 * port chosen by the system, and reads it back from the profile's `DevToolsActivePort` file.
 */
export const BROWSER_ARGUMENTS_VARIABLE = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";

/**
 * The browser argument that opens DevTools on a port of the system's choosing.
 */
export const DEVTOOLS_ARGUMENT = "--remote-debugging-port=0";

/**
 * The variable WebView2 reads its profile folder from (ADR-0329).
 */
export const WEBVIEW_VARIABLE = "WEBVIEW2_USER_DATA_FOLDER";

/**
 * Every folder of one run, each inside the scratch folder.
 */
export interface ScratchLayout {
  /**
   * The scratch folder itself.
   */
  readonly root: string;
  /**
   * The profile: USERPROFILE and HOME.
   */
  readonly home: string;
  /**
   * APPDATA, where the app keeps its data folder, `Notorious`.
   */
  readonly roaming: string;
  /**
   * LOCALAPPDATA.
   */
  readonly local: string;
  /**
   * TMP and TEMP.
   */
  readonly temporary: string;
  /**
   * The default vault place the app offers, `Documents\Notorious` in the profile.
   */
  readonly defaultLocation: string;
  /**
   * The folder the run types as the new vault's location, inside the default place, so the
   * app makes the vault without asking Windows' folder dialog to confirm it (ADR-0170).
   */
  readonly vaultLocation: string;
  /**
   * The profile's Desktop, which Windows' save dialog opens its navigation pane on.
   */
  readonly desktop: string;
  /**
   * The folder the run saves its pictures into through Windows' save dialog (#1414), beside the
   * default vault place, never inside a vault.
   */
  readonly exports: string;
  /**
   * The webview's profile.
   */
  readonly webview: string;
}

/**
 * The folders of a run in `root`, an absolute Windows folder.
 */
export function scratchLayout(root: string): ScratchLayout {
  const base = normalize(root);
  const home = join(base, "home");
  const local = join(home, "AppData", "Local");
  const defaultLocation = join(home, "Documents", "Notorious");
  return {
    root: base,
    home,
    roaming: join(home, "AppData", "Roaming"),
    local,
    temporary: join(local, "Temp"),
    defaultLocation,
    vaultLocation: join(defaultLocation, "Runs"),
    desktop: join(home, "Desktop"),
    exports: join(home, "Documents", "Exports"),
    webview: join(base, "webview"),
  };
}

/**
 * The folders made before the app starts, parents first.
 */
export function foldersToMake(layout: ScratchLayout): string[] {
  return [
    layout.home,
    layout.roaming,
    layout.local,
    layout.temporary,
    layout.defaultLocation,
    layout.desktop,
    layout.exports,
  ];
}

/**
 * The environment the app is started with: the one the run inherited, without any variable
 * that starts with `NOTORIOUS_` (a development page folder would make the app read another
 * page than the build's) or names a webview, and with every folder the app, WebView2 and
 * Windows write to pointing inside the scratch folder, and DevTools opened. Windows names
 * variables without regard to case, so an inherited `Appdata` is replaced too.
 */
export function scratchEnvironment(
  inherited: Readonly<Record<string, string>>,
  layout: ScratchLayout,
): Record<string, string> {
  const replaced: Record<string, string> = {
    USERPROFILE: layout.home,
    HOME: layout.home,
    APPDATA: layout.roaming,
    LOCALAPPDATA: layout.local,
    "TMP": layout.temporary,
    "TEMP": layout.temporary,
    [WEBVIEW_VARIABLE]: layout.webview,
    [BROWSER_ARGUMENTS_VARIABLE]: DEVTOOLS_ARGUMENT,
  };
  const names = new Set(Object.keys(replaced).map((name) => name.toUpperCase()));
  const kept = Object.entries(inherited).filter(([name]) => {
    const upper = name.toUpperCase();
    return !names.has(upper) && !upper.startsWith("NOTORIOUS_") && !upper.startsWith("WEBVIEW2_");
  });
  // Entries become own fields, so a variable named like a prototype member stays a variable.
  return Object.fromEntries([...kept, ...Object.entries(replaced)]);
}

/**
 * A path compared as Windows compares them: separators made one, case ignored, no trailing
 * separator.
 */
function comparable(path: string): string {
  return normalize(path).replace(/[\\/]+$/, "").toLowerCase();
}

/**
 * True when `path` is `folder` or inside it, as Windows compares paths.
 */
export function isSameOrInside(folder: string, path: string): boolean {
  const outer = comparable(folder);
  const inner = comparable(path);
  return inner === outer || inner.startsWith(`${outer}\\`);
}

/**
 * The person's own folders the run must never reach, from the environment it was started in:
 * the app's data folder, the default vault place, and the profile itself.
 */
export function ownFolders(environment: (name: string) => string | undefined): string[] {
  const folders: string[] = [];
  const profile = environment("USERPROFILE");
  const appData = environment("APPDATA");
  if (profile !== undefined && isAbsolute(profile)) {
    folders.push(join(profile, "Documents", "Notorious"));
  }
  if (appData !== undefined && isAbsolute(appData)) folders.push(join(appData, "Notorious"));
  return folders;
}

/**
 * Why `root` cannot be the scratch folder, or null when it can: it must be an absolute local
 * folder no longer than `MAX_SCRATCH_LENGTH`, not a drive's root, and neither inside nor
 * holding any of the person's own folders (`ownFolders`) or their profile.
 */
export function scratchProblem(
  root: string,
  environment: (name: string) => string | undefined,
): string | null {
  if (typeof root !== "string" || root.length === 0) return "no scratch folder was named";
  if (root.length > MAX_SCRATCH_LENGTH) {
    return `the scratch folder is longer than ${MAX_SCRATCH_LENGTH} characters`;
  }
  const control = [...root].some((character) => (character.codePointAt(0) ?? 0) < 32);
  if (control || /[<>"|?*]/.test(root)) {
    return "the scratch folder holds a character Windows refuses";
  }
  if (!isAbsolute(root) || root.startsWith("\\\\") || root.startsWith("//")) {
    return "the scratch folder must be an absolute folder on this computer";
  }
  if (comparable(root) === comparable(parse(normalize(root)).root)) {
    return "the scratch folder must not be a drive's root";
  }
  // A folder inside the person's data would be written into it; one around it would hold it.
  for (const own of ownFolders(environment)) {
    if (isSameOrInside(own, root) || isSameOrInside(root, own)) {
      return `the scratch folder must stay apart from ${own}`;
    }
  }
  const profile = environment("USERPROFILE");
  if (profile !== undefined && isAbsolute(profile) && isSameOrInside(root, profile)) {
    return `the scratch folder must not hold the profile ${profile}`;
  }
  return null;
}

/**
 * Why a path the app reports (its vault's folder, its data folder) is not inside the scratch
 * folder, or null when it is. The run stops at once on a problem, before it edits anything.
 */
export function outsideScratch(layout: ScratchLayout, what: string, path: string): string | null {
  return isSameOrInside(layout.root, path)
    ? null
    : `the app's ${what} ${path} is outside the scratch folder ${layout.root}`;
}
