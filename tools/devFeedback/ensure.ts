/**
 * @module
 * Makes sure a feedback server is running for a development server that wants one (ADR-0562). A
 * server that `deno task feedback serve` started is used as it is; otherwise one is started inside
 * the caller and stops with it. `NOTORIOUS_DEV_FEEDBACK=off` turns the tool off. Nothing here runs
 * in the packaged app: only `tools/pageDev.ts` and Storybook's configuration import it.
 */
import { fromFileUrl, join } from "@std/path";
import { loggedFallback } from "@notorious/validation/errorReports";
import { readSession, serverIsUp } from "./access.ts";
import { FEEDBACK_SWITCH_VARIABLE } from "./marker.ts";
import { startFeedbackServer } from "./server.ts";

/**
 * The store's folder: `.feedback` at the repository's root.
 */
export const FEEDBACK_ROOT = fromFileUrl(new URL("../../.feedback", import.meta.url));

/**
 * Where a page loads the overlay from, and the token it sends.
 */
export interface FeedbackEndpoint {
  readonly origin: string;
  readonly token: string;
  /**
   * Stops the server when this call started it; does nothing when another process did.
   */
  readonly stop: () => Promise<void>;
}

/**
 * True when the switch variable turns the tool off.
 */
export function feedbackIsOff(value: string | undefined): boolean {
  return value !== undefined && ["off", "0", "false", "no"].includes(value.trim().toLowerCase());
}

/**
 * The running server's endpoint, starting one when none runs; null when the tool is off.
 */
export async function ensureFeedback(
  root: string = FEEDBACK_ROOT,
  switchValue: string | undefined = Deno.env.get(FEEDBACK_SWITCH_VARIABLE),
): Promise<FeedbackEndpoint | null> {
  if (feedbackIsOff(switchValue)) return null;
  const session = await readSession(root);
  if (session !== null && await serverIsUp(session)) {
    return {
      origin: `http://127.0.0.1:${session.port}`,
      token: session.token,
      stop: () => Promise.resolve(),
    };
  }
  const server = await startFeedbackServer({ root, overlayPath: join(root, "overlay.js") });
  return { origin: server.url, token: server.token, stop: () => server.close() };
}

/**
 * Like `ensureFeedback`, but a failure to start the tool never reaches the caller (ADR-0319): it is
 * logged and the caller carries on without the tool. `ensure` is the function that starts it, which
 * a test replaces with one that fails.
 */
export async function ensureFeedbackSafely(
  ensure: () => Promise<FeedbackEndpoint | null> = () => ensureFeedback(),
): Promise<FeedbackEndpoint | null> {
  try {
    return await ensure();
  } catch (error) {
    return loggedFallback(error, null, "process");
  }
}
