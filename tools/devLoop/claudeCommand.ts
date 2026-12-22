/**
 * @module
 * How the dev loop starts the owner's installed `claude`, in one place: the environment the child
 * is given, the tools it may use without asking, and the command line of a cold run (one prompt on
 * stdin, then the process ends) and of a warm session (one line on stdin for each turn, the process
 * stays, ADR-0638). Both load the user, project and local settings as an interactive session does
 * and carry the standing prompt of `standingPrompt.ts`.
 */
import { STANDING_PROMPT } from "./standingPrompt.ts";

/**
 * The tools the agent may use without asking, beyond file edits: quick checks and reading git.
 */
export const ALLOWED_TOOLS: readonly string[] = [
  "Bash(deno check:*)",
  "Bash(deno lint:*)",
  "Bash(deno fmt:*)",
  "Bash(git status:*)",
  "Bash(git diff:*)",
  "Bash(git log:*)",
];

/**
 * The environment variables the child `claude` is given: where to find programs and the home
 * and profile folders (so it finds the owner's own login the way any session does), the
 * temporary folder, and the few `deno` and `git` settings. A key or token variable in the
 * shell (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, any cloud
 * provider's) is never passed, so it cannot silently replace the owner's login.
 */
export const CHILD_ENVIRONMENT_NAMES: readonly string[] = [
  "PATH",
  "Path",
  "PATHEXT",
  "USERPROFILE",
  "HOME",
  "APPDATA",
  "LOCALAPPDATA",
  "SystemRoot",
  "SYSTEMROOT",
  "ComSpec",
  "TEMP",
  "TMP",
  "TMPDIR",
  "CLAUDE_CONFIG_DIR",
  "DENO_DIR",
  "DENO_INSTALL_ROOT",
  "GIT_EXEC_PATH",
  "LANG",
  "TERM",
];

/**
 * The allowlisted part of `source`: only the names above, each only when set.
 */
export function childEnvironment(source: Pick<Deno.Env, "get">): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const name of CHILD_ENVIRONMENT_NAMES) {
    const value = source.get(name);
    if (value !== undefined) environment[name] = value;
  }
  return environment;
}

/**
 * The file name of the empty tool server list, beside the loop's settings files.
 */
export const NO_SERVERS_FILE = "devloop.noservers.json";

/**
 * The contents of the empty tool server list, which `--strict-mcp-config` reads as "no servers".
 */
export const NO_SERVERS_CONFIG = '{"mcpServers":{}}';

/**
 * The arguments of the `claude` command for one run. `warm` keeps the process for many turns
 * (input as stream-json lines); otherwise the prompt is read from stdin whole. The settings of the
 * user, the project and the local checkout are all loaded, and `--allowedTools` stays last because
 * it takes every argument after it. `noServersPath` names a file with no tool servers, for a step
 * that uses none (design mode's read only variations).
 */
export function claudeArguments(
  warm: boolean,
  settingsPath?: string | undefined,
  noServersPath?: string | undefined,
  partial = false,
): string[] {
  return [
    "-p",
    ...(warm ? ["--input-format", "stream-json"] : []),
    "--output-format",
    "stream-json",
    "--verbose",
    // The words of the reply as they are written, for a step that shows its answer piece by piece.
    ...(partial ? ["--include-partial-messages"] : []),
    "--setting-sources",
    "user,project,local",
    "--permission-mode",
    "acceptEdits",
    "--no-session-persistence",
    "--append-system-prompt",
    singleLine(STANDING_PROMPT),
    ...(settingsPath === undefined ? [] : ["--settings", settingsPath]),
    // A read only step needs no tool server: starting the owner's would cost a connection each.
    ...(noServersPath === undefined ? [] : ["--strict-mcp-config", "--mcp-config", noServersPath]),
    "--allowedTools",
    ...ALLOWED_TOOLS,
  ];
}

/**
 * The text on one line, so it passes through any command shim as a single plain argument.
 */
export function singleLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}
