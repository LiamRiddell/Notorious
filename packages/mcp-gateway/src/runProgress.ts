/**
 * @module
 * A Code Mode run's output as MCP progress (ADR-0413 decision 15, #1775). When a `tools/call` of
 * `notorious_run` carries `_meta.progressToken`, each line the script writes with `console.log` goes
 * to the client as a `notifications/progress` while the script runs, so an agent sees a long run
 * work instead of waiting in silence. The final answer still holds the whole output; progress is
 * only earlier word of it.
 *
 * A token the client sends is untrusted: it must be a string of at most 200 characters or a whole
 * number, and nothing else is echoed. A run sends at most MAX_PROGRESS_NOTIFICATIONS of them and
 * each line is cut to MAX_PROGRESS_LINE characters, so a script that logs in a loop cannot flood
 * the client; the lines past the cap are in the final answer. A client that did not ask, or a
 * session with no connection to notify, gets no progress.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["tools/call with _meta.progressToken"] --> SINK["A sink for this run"]
 *   LOG["console.log line, kept within the output limit"] --> SINK
 *   SINK -->|"at most 200, each cut to 2,000 characters"| NOTE["notifications/progress"]
 *   NOTE --> CLIENT["The client"]
 * ```
 */
import { cutText } from "@notorious/mcp-code-mode";
import { ownField } from "@notorious/validation";
import type { Notify } from "./gateway.ts";
import type { ProgressSink } from "./codeModeTools.ts";

/**
 * The most progress notifications one run sends.
 */
export const MAX_PROGRESS_NOTIFICATIONS = 200;

/**
 * The most characters of a line a progress notification carries.
 */
export const MAX_PROGRESS_LINE = 2_000;

/**
 * The longest progress token the gateway echoes back.
 */
export const MAX_PROGRESS_TOKEN = 200;

/**
 * The notification's method, as the MCP specification names it.
 */
export const PROGRESS_NOTIFICATION = "notifications/progress";

/**
 * The progress token a request's `params` carries, or null: a string of at most
 * MAX_PROGRESS_TOKEN characters or a safe whole number, read from the `_meta` field the request
 * itself has (an inherited property is nothing).
 */
export function progressTokenOf(params: Readonly<Record<string, unknown>>): string | number | null {
  const meta = ownField(params, "_meta");
  if (typeof meta !== "object" || meta === null || Array.isArray(meta)) return null;
  const token = ownField(meta, "progressToken");
  if (typeof token === "string" && token.length > 0 && token.length <= MAX_PROGRESS_TOKEN) {
    return token;
  }
  return typeof token === "number" && Number.isSafeInteger(token) ? token : null;
}

/**
 * The sink for one run's output: a notification a line, numbered from 1 so progress only grows,
 * up to the cap; null when the client sent no token or the session has nowhere to notify.
 */
export function progressSinkFor(
  params: Readonly<Record<string, unknown>>,
  notify: Notify | undefined,
): ProgressSink | null {
  const token = progressTokenOf(params);
  if (token === null || notify === undefined) return null;
  let sent = 0;
  return (line) => {
    if (sent >= MAX_PROGRESS_NOTIFICATIONS) return;
    sent += 1;
    notify({
      jsonrpc: "2.0",
      method: PROGRESS_NOTIFICATION,
      params: { progressToken: token, progress: sent, message: cutText(line, MAX_PROGRESS_LINE) },
    });
  };
}
