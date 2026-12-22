/**
 * @module
 * Answers Windows' real save dialog for the everyday run's picture exports (#1414). The app shows
 * the dialog from its dialog worker (ADR-0061) as a window of its own process, outside the page,
 * so DevTools cannot reach it. The run starts Windows PowerShell with a short script that finds
 * the dialog among the app's windows by its class (`#32770`) and its title, and answers it with
 * window messages, as Windows' own accessibility tools do: the file's full path is put in the
 * dialog's File name field (control 1001) with `WM_SETTEXT`, read back, and Save is pressed with
 * `WM_COMMAND IDOK`; Cancel is `WM_COMMAND IDCANCEL`. Messages go to the dialog's windows alone,
 * never as keystrokes, so nothing the person is typing elsewhere is touched, and the dialog does
 * not need to be in front.
 *
 * The script is fixed text: the process, the title, the answer and the path reach it through
 * environment variables, never inside the script, so no path can become code. A path is accepted
 * only inside the run's export folder and ending in `.png`. A message Windows raises over the
 * dialog ("Location is not available", "Confirm Save As") is closed, the dialog is canceled, and
 * the run is told its title, so the run never leaves a dialog open behind it.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Run as Everyday run
 *   participant Shell as powershell.exe
 *   participant Dialog as Save dialog (notorious.exe)
 *   Run->>Shell: script, with the process, title, answer and path in its environment
 *   Shell->>Dialog: find it by class and title
 *   Shell->>Dialog: WM_SETTEXT on File name, then WM_COMMAND IDOK (or IDCANCEL)
 *   Dialog-->>Shell: closed
 *   Shell-->>Run: one line of JSON: saved, canceled, or why not
 * ```
 */
import { encodeBase64 } from "@std/encoding/base64";
import { isAbsolute, join, normalize } from "@std/path/windows";
import { checkJson, fieldsOf, type InferReadonly, oneOf, text } from "@notorious/validation";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import { isSameOrInside, type ScratchLayout } from "./scratchFolders.ts";

/**
 * How long the script waits for the dialog to show, and then for it to close after an answer.
 */
export const DIALOG_TIMEOUT_MS = 20_000;

/**
 * How long the run gives Windows PowerShell beyond the dialog's own wait: it compiles the script's
 * window calls as it starts, which takes a few seconds on a busy computer.
 */
export const SHELL_START_MS = 30_000;

/**
 * The longest path a save answer types, short of Windows' 260 character limit.
 */
export const MAX_DIALOG_PATH = 259;

/**
 * The environment variables the script reads its orders from.
 */
export const DIALOG_VARIABLES = Object.freeze({
  process: "NOTORIOUS_DIALOG_PROCESS",
  title: "NOTORIOUS_DIALOG_TITLE",
  answer: "NOTORIOUS_DIALOG_ANSWER",
  path: "NOTORIOUS_DIALOG_PATH",
  timeout: "NOTORIOUS_DIALOG_TIMEOUT",
});

/**
 * How the run answers one save dialog: save under a full path, or cancel.
 */
export type SaveAnswer =
  | { readonly kind: "save"; readonly path: string }
  | { readonly kind: "cancel" };

/**
 * What the script reports: the dialog `saved` or `canceled` as asked; `missing`, no dialog with
 * the title showed; `message`, Windows raised a message over it (its title is the detail);
 * `refused`, the File name field was missing or would not take the path; `stuck`, it stayed open.
 */
export const DIALOG_OUTCOME = fieldsOf({
  outcome: oneOf(["saved", "canceled", "missing", "message", "refused", "stuck"]),
  detail: text({ max: 2_000 }),
});

/**
 * One report, read.
 */
export type DialogOutcome = InferReadonly<typeof DIALOG_OUTCOME>;

/**
 * The script Windows PowerShell runs. Its window calls are C# compiled by `Add-Type`; it reads
 * everything it acts on from `DIALOG_VARIABLES` and prints one line of JSON.
 */
export const SAVE_DIALOG_SCRIPT = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class NotoriousSaveDialog {
  delegate bool Visitor(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visitor visit, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visitor visit, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr wide, string text);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr wide, StringBuilder text);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr wide, IntPtr low);
  const uint OWNER = 4, SET_TEXT = 0x0C, GET_TEXT = 0x0D, CLOSE = 0x10, COMMAND = 0x111;
  const int OK = 1, CANCEL = 2, FILE_NAME = 1001, SETTLE_MS = 700;
  static string ClassOf(IntPtr window) { var name = new StringBuilder(256); GetClassNameW(window, name, 256); return name.ToString(); }
  static string TitleOf(IntPtr window) { var title = new StringBuilder(512); GetWindowTextW(window, title, 512); return title.ToString(); }
  static List<IntPtr> Dialogs(uint process) {
    var found = new List<IntPtr>();
    EnumWindows((window, data) => {
      uint owner; GetWindowThreadProcessId(window, out owner);
      if (owner == process && IsWindowVisible(window) && ClassOf(window) == "#32770") found.Add(window);
      return true;
    }, IntPtr.Zero);
    return found;
  }
  static IntPtr Message(uint process, IntPtr dialog) {
    foreach (var window in Dialogs(process)) if (GetWindow(window, OWNER) == dialog) return window;
    return IntPtr.Zero;
  }
  static IntPtr FileNameField(IntPtr dialog) {
    var field = IntPtr.Zero;
    EnumChildWindows(dialog, (window, data) => {
      if (field == IntPtr.Zero && ClassOf(window) == "Edit" && GetDlgCtrlID(window) == FILE_NAME) field = window;
      return true;
    }, IntPtr.Zero);
    return field;
  }
  static bool Gone(IntPtr dialog, Stopwatch clock, int timeoutMs) {
    while (IsWindow(dialog) && IsWindowVisible(dialog)) {
      if (clock.ElapsedMilliseconds > timeoutMs) return false;
      Thread.Sleep(100);
    }
    return true;
  }
  static string[] Cancel(IntPtr dialog, string outcome, string detail, Stopwatch clock, int timeoutMs) {
    PostMessageW(dialog, COMMAND, new IntPtr(CANCEL), IntPtr.Zero);
    Gone(dialog, clock, timeoutMs * 2);
    return new[] { outcome, detail };
  }
  static string[] Raised(uint process, IntPtr dialog, Stopwatch clock, int timeoutMs) {
    var message = Message(process, dialog);
    if (message == IntPtr.Zero) return null;
    var title = TitleOf(message);
    PostMessageW(message, CLOSE, IntPtr.Zero, IntPtr.Zero);
    Thread.Sleep(SETTLE_MS);
    return Cancel(dialog, "message", title, clock, timeoutMs);
  }
  static string[] Answered(uint process, IntPtr dialog, Stopwatch clock, int timeoutMs) {
    while (IsWindow(dialog) && IsWindowVisible(dialog)) {
      var raised = Raised(process, dialog, clock, timeoutMs);
      if (raised != null) return raised;
      if (clock.ElapsedMilliseconds > timeoutMs * 2) return Cancel(dialog, "stuck", "the save dialog stayed open", clock, timeoutMs);
      Thread.Sleep(100);
    }
    return null;
  }
  public static string[] Answer(uint process, string title, string answer, string path, int timeoutMs) {
    var clock = Stopwatch.StartNew();
    var dialog = IntPtr.Zero;
    while (dialog == IntPtr.Zero) {
      foreach (var window in Dialogs(process)) if (GetWindow(window, OWNER) == IntPtr.Zero && TitleOf(window) == title) dialog = window;
      if (dialog != IntPtr.Zero) break;
      if (clock.ElapsedMilliseconds > timeoutMs) return new[] { "missing", "no save dialog titled " + title + " showed" };
      Thread.Sleep(100);
    }
    // A message Windows raises as the dialog opens (a missing folder) shows within a moment.
    Thread.Sleep(SETTLE_MS);
    var stopped = Raised(process, dialog, clock, timeoutMs);
    if (stopped != null) return stopped;
    if (answer == "cancel") {
      PostMessageW(dialog, COMMAND, new IntPtr(CANCEL), IntPtr.Zero);
      return Gone(dialog, clock, timeoutMs * 2) ? new[] { "canceled", "" } : new[] { "stuck", "the save dialog stayed open after Cancel" };
    }
    var field = FileNameField(dialog);
    if (field == IntPtr.Zero) return Cancel(dialog, "refused", "the save dialog has no File name field", clock, timeoutMs);
    SendMessageW(field, SET_TEXT, IntPtr.Zero, path);
    var typed = new StringBuilder(1024);
    SendMessageW(field, GET_TEXT, new IntPtr(1024), typed);
    if (typed.ToString() != path) return Cancel(dialog, "refused", "the File name field holds " + typed, clock, timeoutMs);
    PostMessageW(dialog, COMMAND, new IntPtr(OK), IntPtr.Zero);
    var after = Answered(process, dialog, clock, timeoutMs);
    return after != null ? after : new[] { "saved", path };
  }
}
'@
$answer = [NotoriousSaveDialog]::Answer([uint32]$env:${DIALOG_VARIABLES.process}, $env:${DIALOG_VARIABLES.title}, $env:${DIALOG_VARIABLES.answer}, $env:${DIALOG_VARIABLES.path}, [int]$env:${DIALOG_VARIABLES.timeout})
[Console]::Out.WriteLine((ConvertTo-Json -Compress @{ outcome = $answer[0]; detail = $answer[1] }))
`;

/**
 * Why `path` cannot be typed into the save dialog, or null when it can: a full Windows path no
 * longer than `MAX_DIALOG_PATH`, with no character Windows refuses and no `.` or `..` part, inside
 * the run's export folder, and naming a `.png` file.
 */
export function dialogPathProblem(layout: ScratchLayout, path: string): string | null {
  if (typeof path !== "string" || path.length === 0) return "no file was named";
  if (path.length > MAX_DIALOG_PATH) {
    return `the path is longer than ${MAX_DIALOG_PATH} characters`;
  }
  const control = [...path].some((character) => (character.codePointAt(0) ?? 0) < 32);
  if (control || /[<>"|?*]/.test(path) || path.indexOf(":", 2) !== -1) {
    return "the path holds a character Windows refuses";
  }
  if (!isAbsolute(path) || path.startsWith("\\\\") || normalize(path) !== path) {
    return "the path must be a full path with no . or .. parts";
  }
  if (!isSameOrInside(layout.exports, path) || path.length <= layout.exports.length + 1) {
    return `the path must name a file inside ${layout.exports}`;
  }
  return /\.png$/.test(path) ? null : "the path must name a .png file";
}

/**
 * The environment the script runs with: the one the run inherited (Windows PowerShell needs its
 * system folders) and the orders, each a variable of its own.
 */
export function dialogEnvironment(
  inherited: Readonly<Record<string, string>>,
  processId: number,
  title: string,
  answer: SaveAnswer,
): Record<string, string> {
  const orders: Record<string, string> = {
    [DIALOG_VARIABLES.process]: String(processId),
    [DIALOG_VARIABLES.title]: title,
    [DIALOG_VARIABLES.answer]: answer.kind,
    [DIALOG_VARIABLES.path]: answer.kind === "save" ? answer.path : "",
    [DIALOG_VARIABLES.timeout]: String(DIALOG_TIMEOUT_MS),
  };
  // Entries become own fields, so a variable named like a prototype member stays a variable.
  return Object.fromEntries([...Object.entries(inherited), ...Object.entries(orders)]);
}

/**
 * The script as Windows PowerShell's `-EncodedCommand` takes it: UTF-16 little endian, in base64.
 */
export function encodedCommand(script: string): string {
  const units = new Uint8Array(script.length * 2);
  for (let i = 0; i < script.length; i++) {
    const unit = script.charCodeAt(i);
    units[i * 2] = unit & 0xff;
    units[i * 2 + 1] = unit >> 8;
  }
  return encodeBase64(units);
}

/**
 * Windows' system folder, `System32` in the Windows folder `systemRoot` names, or in `C:\Windows`
 * when it names none that is a full local path. Programs the run starts come from here rather
 * than the search path, so no other program of the same name is run.
 */
export function systemFolder(systemRoot: string | undefined): string {
  const root = systemRoot !== undefined && isAbsolute(systemRoot) && !systemRoot.startsWith("\\\\")
    ? systemRoot
    : "C:\\Windows";
  return join(root, "System32");
}

/**
 * Windows PowerShell, from the system folder.
 */
export function powershellPath(systemRoot: string | undefined): string {
  return join(systemFolder(systemRoot), "WindowsPowerShell", "v1.0", "powershell.exe");
}

/**
 * The script's report, from what it printed: its last line read as `DIALOG_OUTCOME`. Throws an
 * `IOError` naming what it printed when that is no report.
 */
export function readOutcome(printed: string): DialogOutcome {
  const line = printed.split(/\r?\n/).map((part) => part.trim()).filter((part) => part !== "").at(
    -1,
  ) ?? "";
  const outcome = checkJson(DIALOG_OUTCOME, line);
  if (!outcome.ok) {
    throw new IOError({
      message: `the save dialog script printed no report: ${line.slice(0, 200)}`,
    });
  }
  return outcome.value;
}

/**
 * Why an outcome is not what `answer` asked for, or null when it is.
 */
export function outcomeProblem(outcome: DialogOutcome, answer: SaveAnswer): string | null {
  const wanted = answer.kind === "save" ? "saved" : "canceled";
  if (outcome.outcome === wanted) return null;
  if (outcome.outcome === "message") {
    return `Windows raised "${outcome.detail}" over the save dialog, which the run closed`;
  }
  return `the save dialog was not ${wanted}: ${outcome.outcome}${
    outcome.detail === "" ? "" : `, ${outcome.detail}`
  }`;
}

/**
 * Answers the save dialog titled `title` that the app with `processId` shows, and answers what the
 * script reported. Throws an `ArgumentError` for a path `dialogPathProblem` refuses, before
 * anything runs, and an `IOError` when Windows PowerShell fails or prints no report.
 */
export async function answerSaveDialog(
  layout: ScratchLayout,
  processId: number,
  title: string,
  answer: SaveAnswer,
): Promise<DialogOutcome> {
  // A path outside the export folder never reaches the dialog.
  if (answer.kind === "save") {
    const problem = dialogPathProblem(layout, answer.path);
    if (problem !== null) throw new ArgumentError({ message: problem });
  }
  const output = await new Deno.Command(powershellPath(Deno.env.get("SystemRoot")), {
    args: [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      encodedCommand(
        SAVE_DIALOG_SCRIPT,
      ),
    ],
    env: dialogEnvironment(Deno.env.toObject(), processId, title, answer),
    clearEnv: true,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(DIALOG_TIMEOUT_MS * 3 + SHELL_START_MS),
  }).output();
  // The script prints one line of JSON; anything else it said is on standard error.
  const printed = new TextDecoder().decode(output.stdout);
  if (!output.success) {
    const said = new TextDecoder().decode(output.stderr).trim().slice(0, 500);
    throw new IOError({
      message: `the save dialog script failed: ${said || printed.slice(0, 500)}`,
    });
  }
  return readOutcome(printed);
}

/**
 * How long PowerShell may take to start before the steps that need it are skipped: a minute.
 */
export const POWERSHELL_START_MS = 60_000;

/**
 * Whether PowerShell starts and ends a trivial command within `limitMs`. The native Save dialog
 * is driven through PowerShell, which on a machine under scan or load can take minutes to start;
 * a run that finds it so skips those steps for the machine and says so, since the app is not at
 * fault. `start` runs the command and is replaced in tests.
 */
export async function powershellStarts(
  limitMs = POWERSHELL_START_MS,
  start: (signal: AbortSignal) => Promise<boolean> = startPowershell,
): Promise<boolean> {
  try {
    return await start(AbortSignal.timeout(limitMs));
  } catch (error) {
    // Only a PowerShell that did not answer in time is the machine's; anything else is passed on.
    if (error instanceof DOMException && error.name === "TimeoutError") return false;
    throw error;
  }
}

/**
 * Starts PowerShell on `exit 0` and answers whether it ended well.
 */
async function startPowershell(signal: AbortSignal): Promise<boolean> {
  const output = await new Deno.Command(powershellPath(Deno.env.get("SystemRoot")), {
    args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "exit 0"],
    stdin: "null",
    stdout: "null",
    stderr: "null",
    signal,
  }).output();
  return output.success;
}
