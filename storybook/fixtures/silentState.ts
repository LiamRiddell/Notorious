/**
 * @module
 * What the silent browser fixture (silentBrowser.stories.tsx) asks, and how the proof run answers
 * it (storybook/scripts/silentBrowserProof.ts). It is a file of its own because Storybook reads
 * every export of a story file as a story.
 */
import { ownField } from "../../packages/validation/module.ts";

/**
 * The variable that carries the address the fixture asks whether to go silent. Vite hands the page
 * only variables whose names start with `STORYBOOK_`.
 */
export const SILENT_STATE_VARIABLE = "STORYBOOK_SILENT_BROWSER_STATE";

/**
 * What the proof run says: go silent, or run as any story does.
 */
export type SilentAnswer = "spin" | "pass";

/**
 * How often the proof run makes the page go silent: only for the first story run that asks (so the
 * second try passes), or every time (so the second try goes silent too).
 */
export type SilentMode = "once" | "always";

/**
 * The address the page asks, from the variables Vite hands it: a loopback `http://127.0.0.1:<port>/`
 * address only, so a page never asks anything else. Answers null when none is named or the one named
 * is not such an address, which leaves the fixture's stories passing.
 */
export function stateAddress(environment: unknown): string | null {
  const named: unknown = ownField(environment, SILENT_STATE_VARIABLE);
  if (typeof named !== "string" || named.length > 100) return null;
  return /^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/state$/.test(named) ? named : null;
}

/**
 * The answer to the `request`th ask (counting from 1) in `mode`.
 */
export function silentAnswer(mode: SilentMode, request: number): SilentAnswer {
  return mode === "always" || request <= 1 ? "spin" : "pass";
}

/**
 * Whether the text the proof run answered tells the page to go silent: exactly `spin`, so anything
 * else, an error page included, leaves the story passing.
 */
export function shouldSpin(answer: string): boolean {
  return answer === "spin";
}
