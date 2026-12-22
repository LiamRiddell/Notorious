/**
 * @module
 * What a stand-in page answers to the picture job's scripts, for the tests that drive it with no
 * browser: a story that settled as `finished` whose play was watched, finished and failed nothing.
 */
import { PLAY_RESULT } from "../scripts/playWatch.ts";

/**
 * The record of a play that was watched, finished and failed nothing, as JSON text.
 */
export const PLAYED_RECORD = '{"watching":true,"finished":true,"failures":[]}';

/**
 * The JSON text a page answers to `script`: the played record to the play's result, and the phase
 * `finished` to anything else.
 */
export function storyAnswer(script: string): string {
  return script === PLAY_RESULT ? PLAYED_RECORD : '"finished"';
}
