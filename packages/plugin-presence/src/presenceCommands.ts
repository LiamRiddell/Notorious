/**
 * @module
 * The presence plugin's commands (ADR-0362, ADR-0373): following another person's view (#153) and
 * the way back (#1254), bringing people to the person's view and turning a bring down (#184),
 * floating emoji (#984) and the cursor chat (#985). They are view commands run by the window that
 * shows the board, so each is in the command palette and, while the plugin is on, in the registry
 * the MCP gateway reads. They are data only, read by the core and the page alike. The agent's own
 * bring (`board.presence.summon`) and reactions (`board.block.react`) stay the shared commands',
 * since the board's actor plans them in its own worker (plugins.md, "What stays core").
 */
import { FLOATING_EMOJI, MAX_CHAT } from "@notorious/protocol";
import {
  type CommandPlugin,
  type KeyBinding,
  list,
  object,
  oneOf,
  optional,
  type Schema,
  text,
  type ViewCommand,
} from "@notorious/commands";

/**
 * The input of `app.view.follow`: the session of the person or agent to follow, as presence
 * names it (#153).
 */
export const FOLLOW_INPUT = object({
  session: text({ min: 1, max: 16, description: "The session to follow, as presence names it" }),
});

/**
 * The input of `app.view.summon` (#184): the sessions to bring to the person's view, or none
 * to bring everyone else on the board.
 */
export const SUMMON_INPUT = object({
  sessions: optional(list(
    text({ min: 1, max: 16, description: "A session to bring, as presence names it" }),
    { max: 100, description: "The people to bring; left out, everyone else on the board" },
  )),
});

/**
 * The input of `app.view.say` (#985, ADR-0238): the short message to show next to the person's
 * cursor, or nothing to open the input where the person types it.
 */
export const SAY_INPUT = object({
  text: optional(text({
    min: 1,
    max: MAX_CHAT,
    description: "The message to show next to your cursor; left out, the input opens",
  })),
});

/**
 * The input of `app.view.float_emoji` (#984, ADR-0237): which of the fixed emoji to float.
 */
export const FLOAT_EMOJI_INPUT = object({
  emoji: oneOf(FLOATING_EMOJI, "The emoji to float from your cursor, one of the fixed set"),
});

/**
 * The keys 1 to 8 that float the emoji in the picker's order, on the board.
 */
function floatKeys(): KeyBinding[] {
  return FLOATING_EMOJI.map((emoji, index) => ({
    keys: String(index + 1),
    when: "board",
    input: { emoji },
  }));
}

/**
 * The input of the commands that take none.
 */
const NOTHING = object({});

/**
 * Builds a view command from its parts.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  keys: readonly KeyBinding[] = [],
): ViewCommand<Input> {
  return {
    kind: "view",
    name,
    title,
    description,
    effect: "write",
    input,
    ...(keys.length === 0 ? {} : { keys }),
  };
}

/**
 * The presence commands, in the order the palette and the tool list show them.
 */
export const PRESENCE_VIEW_COMMANDS: readonly ViewCommand[] = Object.freeze([
  view(
    "app.view.follow",
    "Follow",
    "Follows another person's view (#153): the view takes theirs each time it changes, " +
      "centered and as wide as the window, eased over 120 ms (a jump with reduced motion). " +
      "An agent's area is its selection, else its pointer. Following stops on your own pan, " +
      "zoom, wheel or press on the board, Escape, Stop, or when they leave. Refused for your " +
      "own session and one nobody on the board has.",
    FOLLOW_INPUT,
  ),
  view(
    "app.view.unfollow",
    "Stop following",
    "Stops following another person's view (#153), leaving the view where it is. Following " +
      "nobody, it changes nothing.",
    NOTHING,
  ),
  view(
    "app.view.follow_again",
    "Follow again",
    "Follows again the person or agent whose view you followed until your own pan, zoom, wheel " +
      "or press moved you away (#1254): the board says you left their view, with Follow again " +
      "and Stay here, until you follow anyone, choose Stay here, press Escape, or they leave. " +
      "A person who was bringing you and still is " +
      "takes you back into that bring. Refused when you moved away from nobody, or they left.",
    NOTHING,
  ),
  view(
    "app.view.stay_here",
    "Stay here",
    "Drops the offer to follow again the person you moved away from (#1254), leaving the view " +
      "where it is. With no offer showing, it changes nothing.",
    NOTHING,
  ),
  view(
    "app.view.summon",
    "Bring everyone to me",
    "Brings everyone else on the board, or only the `sessions` named, to your view (#151, " +
      "#184): each person whose settings allow it follows your view, centered and as wide as " +
      "their window, until you release them with `app.view.release`, they press Stop or the " +
      "board, or you leave. Their board says you brought them. Anyone following someone else " +
      "stops first. Your own following stops too, so the view they come to stays put. An " +
      "agent you bring has no screen to move: its board's people resource tells it you are " +
      "bringing it and what you are looking at (#1254). A person hears a bring from one " +
      "person at most once every 2 seconds.",
    SUMMON_INPUT,
  ),
  view(
    "app.view.not_now",
    "Not now",
    "Turns down the bring that is counting down on your board (#184): you do not follow the " +
      "person who is bringing you, and their bring is not offered again until they stop " +
      "bringing. With no bring counting down, it changes nothing.",
    NOTHING,
  ),
  view(
    "app.view.float_emoji",
    "Float an emoji",
    "Floats one emoji from the fixed set (#984): it rises and fades from your cursor on every " +
      "other person's screen, and on yours. It is live only and nothing is written to the board. " +
      "You can float one every 400 ms; a quicker one is refused and says so. Agents have no " +
      "pointer to rise from and do not float emoji. The keys 1 to 8 float the emoji in the " +
      "picker's order.",
    FLOAT_EMOJI_INPUT,
    floatKeys(),
  ),
  view(
    "app.view.emoji_picker",
    "Emoji picker",
    "Opens the small picker of floating emoji (#984) at the bottom of the board, or closes it " +
      "when it is open.",
    NOTHING,
    [{ keys: "Shift+E", when: "board" }],
  ),
  view(
    "app.view.release",
    "Stop bringing people",
    "Stops bringing people to your view (#184): each person you brought stops following you " +
      "and their view stays where it is. Bringing no one, it changes nothing.",
    NOTHING,
  ),
  view(
    "app.view.say",
    "Chat at the cursor",
    "Without `text`, opens a one-line input at the cursor (#985, ADR-0238): Enter sends, " +
      "Escape closes it. With `text` (1 to 80 characters), shows that message next to your " +
      "cursor on every screen for 5 seconds, the last quarter fading. The message travels " +
      "with presence and is stored nowhere. It is plain text: hidden and direction-changing " +
      "characters are taken out. A second message within 1 second of the last is refused.",
    SAY_INPUT,
    [{ keys: "/", when: "board" }],
  ),
]);

/**
 * What the presence plugin hands the command registry of every process (ADR-0364).
 */
export const PRESENCE_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "presence",
  commands: PRESENCE_VIEW_COMMANDS,
});
