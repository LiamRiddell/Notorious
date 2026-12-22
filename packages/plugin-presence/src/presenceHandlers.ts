/**
 * @module
 * How the presence commands run on the board's screen (ADR-0364): each asks the open board's
 * presence part (`BoardPort.part`) to follow, bring, chat or float, and a refusal is thrown by
 * name, which the page's runner says in the status line. Their inputs are read against the
 * commands' own schemas.
 */
import { PageCommandError, type PluginHandler, type PluginPort } from "@notorious/app/plugin";
import { chatRefusalText } from "./cursorChat.ts";
import { PresenceBoardPart } from "./presenceBoardPart.ts";
import { FLOAT_EMOJI_INPUT, FOLLOW_INPUT, SAY_INPUT, SUMMON_INPUT } from "./presenceCommands.ts";

/**
 * The open board's presence part, or a refusal by name when the board has none (a page composed
 * without the presence plugin's part).
 */
function presence(port: PluginPort, command: string): PresenceBoardPart {
  const part = port.part("presence");
  if (!(part instanceof PresenceBoardPart)) {
    throw new PageCommandError(`${command}: this board has no presence`);
  }
  return part;
}

/**
 * `app.view.follow`: follows a session's view, refused by name for the person's own session and
 * for one nobody on the board has.
 */
function follow(input: unknown, port: PluginPort): void {
  const { session } = FOLLOW_INPUT.read(input, "input");
  const refusal = presence(port, "app.view.follow").follow(session);
  if (refusal === "own") throw new PageCommandError("app.view.follow: you cannot follow yourself");
  if (refusal === "unknown") {
    throw new PageCommandError("app.view.follow: nobody else on this board has that session");
  }
}

/**
 * `app.view.follow_again` (#1254): follows again the leader the person moved away from, refused
 * by name when there is none or they left the board.
 */
function followAgain(_input: unknown, port: PluginPort): void {
  const refusal = presence(port, "app.view.follow_again").followAgain();
  if (refusal === "none") {
    throw new PageCommandError("app.view.follow_again: you moved away from nobody to go back to");
  }
  if (refusal === "unknown") {
    throw new PageCommandError("app.view.follow_again: the person you followed left the board");
  }
}

/**
 * `app.view.summon`: brings everyone else to the person's view; following someone else stops
 * first, so the view everyone comes to stays put.
 */
function summon(input: unknown, port: PluginPort): void {
  const { sessions } = SUMMON_INPUT.read(input, "input");
  const part = presence(port, "app.view.summon");
  part.unfollow();
  part.stayHere();
  if (!part.summon(sessions)) {
    throw new PageCommandError("app.view.summon: none of those sessions is anyone else");
  }
}

/**
 * `app.view.say` (#985, ADR-0238): without `text`, opens the cursor chat input; with it, shows
 * the message next to the person's cursor on every screen for a few seconds. A message with
 * nothing visible in it, or sent too soon after the last, is refused by name.
 */
function say(input: unknown, port: PluginPort): void {
  const { text } = SAY_INPUT.read(input, "input");
  const part = presence(port, "app.view.say");
  if (text === undefined) {
    part.openChat();
    return;
  }
  const refusal = part.say(text);
  if (refusal !== null) throw new PageCommandError(`app.view.say: ${chatRefusalText(refusal)}`);
}

/**
 * `app.view.float_emoji`: floats an emoji from the person's pointer, refused by name when the last
 * was sent less than a moment ago.
 */
function floatEmoji(input: unknown, port: PluginPort): void {
  const { emoji } = FLOAT_EMOJI_INPUT.read(input, "input");
  if (presence(port, "app.view.float_emoji").floatEmoji(emoji) === "too_soon") {
    throw new PageCommandError("app.view.float_emoji: wait a moment before floating another");
  }
}

/**
 * The presence commands' handlers, by name.
 */
export const PRESENCE_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.view.follow": { run: follow },
  "app.view.unfollow": { run: (_, port) => void presence(port, "app.view.unfollow").unfollow() },
  "app.view.follow_again": { run: followAgain },
  "app.view.stay_here": {
    run: (_, port) => void presence(port, "app.view.stay_here").stayHere(),
  },
  "app.view.summon": { run: summon },
  "app.view.release": { run: (_, port) => void presence(port, "app.view.release").release() },
  "app.view.say": { run: say },
  "app.view.not_now": { run: (_, port) => void presence(port, "app.view.not_now").notNow() },
  "app.view.float_emoji": { run: floatEmoji },
  "app.view.emoji_picker": {
    run: (_, port) => presence(port, "app.view.emoji_picker").toggleEmojiPicker(),
  },
});
