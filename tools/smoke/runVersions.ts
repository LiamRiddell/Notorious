/**
 * @module
 * The versions the everyday run went on, kept in its report (#1414): Windows', as `ver` prints it,
 * and the WebView2 runtime's, as DevTools names it (`Browser.getVersion`). A goal the run is the
 * evidence for records both, so a later run on another Windows or WebView2 can be told apart.
 *
 * ```mermaid
 * flowchart LR
 *   Ver[cmd /c ver] --> Windows[Windows 10.0.26200.9711]
 *   DevTools[Browser.getVersion] --> WebView[Edg/... product]
 *   Windows & WebView --> Report[everydayRun.json: versions]
 * ```
 */
import { join } from "@std/path/windows";
import { fieldsOf, read, text } from "@notorious/validation";
import type { DevToolsSession } from "./devTools.ts";
import { systemFolder } from "./saveDialog.ts";

/**
 * The versions of one run.
 */
export interface RunVersions {
  /**
   * Windows' version, four numbers, or "unknown".
   */
  readonly windows: string;
  /**
   * The WebView2 runtime's product and version, as DevTools names it.
   */
  readonly webview: string;
}

/**
 * Windows' version in what `ver` printed ("Microsoft Windows [Version 10.0.26200.9711]"), or
 * "unknown" when it printed none.
 */
export function windowsVersion(printed: string): string {
  const found = /\[Version (\d{1,5}(?:\.\d{1,6}){1,3})\]/.exec(String(printed).slice(0, 1_000));
  return found?.[1] ?? "unknown";
}

/**
 * What `Browser.getVersion` answers, as much as the run keeps.
 */
const BROWSER_VERSION = fieldsOf({ product: text({ max: 200 }) });

/**
 * The versions of Windows and of the WebView2 runtime the app's page runs in.
 */
export async function runVersions(session: DevToolsSession): Promise<RunVersions> {
  const browser = read(BROWSER_VERSION, await session.call("Browser.getVersion"), "the browser");
  const output = await new Deno.Command(join(systemFolder(Deno.env.get("SystemRoot")), "cmd.exe"), {
    args: ["/d", "/c", "ver"],
    stdin: "null",
    stdout: "piped",
    stderr: "null",
  }).output();
  return {
    windows: windowsVersion(new TextDecoder().decode(output.stdout)),
    webview: browser.product,
  };
}
