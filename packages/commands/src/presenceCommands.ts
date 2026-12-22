/**
 * @module
 * The commands an agent uses to bring people to look where it is looking (#184, ADR-0227). They
 * are selection commands in the registry's sense: they change only the agent's own presence on a
 * board, never board data, and the board's actor runs them. The plan holds the bring; the actor
 * checks it against who is on the board and the rate limit, and sets or clears the agent's
 * `bring`, which each person's window answers with the Not now notice.
 */
import { MAX_BROUGHT, SESSION_ID_PATTERN } from "@notorious/protocol";
import type { SelectionCommand } from "./registry.ts";
import { type Infer, list, object, optional, text } from "./schema.ts";

/**
 * How long an agent must wait before it brings the same person again, in milliseconds (#184).
 */
export const BRING_AGAIN_MS = 30_000;

/**
 * The input of `board.presence.summon`: the sessions to bring, or none for every person on the
 * board.
 */
export const PRESENCE_SUMMON_INPUT = object({
  sessions: optional(list(
    text({
      pattern: SESSION_ID_PATTERN,
      max: 16,
      description: "A person's session, as the board's presence names it (s followed by digits)",
    }),
    {
      max: MAX_BROUGHT,
      unique: true,
      description: "The people to bring; left out, every person on the board",
    },
  )),
});

/**
 * The input of `board.presence.release`: nothing.
 */
const NOTHING = object({});

/**
 * The commands that bring people to an agent's view, and let them go.
 */
export const PRESENCE_COMMANDS: readonly SelectionCommand[] = [
  summonCommand(),
  releaseCommand(),
];

/**
 * Builds `board.presence.summon`, typed by its input schema.
 */
function summonCommand(): SelectionCommand<Infer<typeof PRESENCE_SUMMON_INPUT>> {
  // The plan only asks; the board's actor checks it against who is there and the rate limit.
  return {
    kind: "selection",
    name: "board.presence.summon",
    title: "Bring people to where you are looking",
    description: "Asks the people on the board to look where you are looking (#184): each " +
      'person\'s window shows "<your name> wants you to follow them" with a Not now button and, ' +
      "after three seconds, follows you to your selection or pointer unless they decline, are " +
      "typing or have being brought turned off. `sessions` names people (their session in the " +
      "board's presence, which the board's people resource lists); left out, every person on " +
      "the board is asked. Agents are never brought this way. You may bring the same person " +
      "once every 30 seconds; asking sooner is refused " +
      "`rate_limited` with how long to wait, and a person in a bring you made less than 30 " +
      "seconds ago is left out and named in the note. Naming a session that is not a person on " +
      "the board is refused `missing`. Stops when you release, or leave the board. Your " +
      "selection is unchanged.",
    effect: "read",
    bringsPeople: true,
    input: PRESENCE_SUMMON_INPUT,
    select: (input, _source, current) => ({
      selection: current,
      dropped: [],
      note: null,
      bring: { release: false, sessions: input.sessions ?? null },
    }),
  };
}

/**
 * Builds `board.presence.release`.
 */
function releaseCommand(): SelectionCommand<Infer<typeof NOTHING>> {
  return {
    kind: "selection",
    name: "board.presence.release",
    title: "Stop bringing people",
    description: "Stops bringing people to where you are looking (#184): each person who " +
      "followed you because of it stops, and their view stays where it is. Bringing no one, it " +
      "changes nothing. Your selection is unchanged.",
    effect: "read",
    input: NOTHING,
    select: (_input, _source, current) => ({
      selection: current,
      dropped: [],
      note: null,
      bring: { release: true, sessions: null },
    }),
  };
}
