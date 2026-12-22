/**
 * @module
 * Stand-ins for the presence plugin's keyed commands (ADR-0373) in the page's keyboard tests: the
 * page's dispatcher, key map and scope rules are the core's, and the commands whose keys they test
 * are the presence plugin's, which no package here may import. Each stand-in has the plugin
 * command's name, input and key, and its handler tells the recording port's presence recorder what
 * it was asked, as the plugin's part would be. Importing this module composes the page with them;
 * the plugin's own commands are tested in `packages/plugin-presence`, and composed in
 * `apps/desktop/plugins/tests/composition.test.ts`.
 */
import { declareCommands } from "./declaredCommands.ts";
import { FLOATING_EMOJI, MAX_CHAT } from "@notorious/protocol";
import {
  type KeyBinding,
  object,
  oneOf,
  optional,
  text,
  type ViewCommand,
} from "@notorious/commands";
import { composePage } from "../src/plugins/pageComposition.ts";
import type { PluginHandler, PluginPort } from "../src/plugins/pagePlugin.ts";
import { PresenceRecorder } from "./recordingPort.ts";

const FLOAT = object({ emoji: oneOf(FLOATING_EMOJI, "The emoji to float") });
const SAY = object({ text: optional(text({ min: 1, max: MAX_CHAT })) });
const NOTHING = object({});

/**
 * A stand-in view command.
 */
function standIn<Input>(
  name: string,
  title: string,
  input: ViewCommand<Input>["input"],
  keys: readonly KeyBinding[],
): ViewCommand<Input> {
  return {
    kind: "view",
    name,
    title,
    description: `Stands in for ${name}.`,
    effect: "write",
    input,
    keys,
  };
}

/**
 * A handler that tells the port's presence recorder `line` of its input.
 */
function recorded(line: (input: unknown) => string): PluginHandler {
  return {
    run: (input: unknown, port: PluginPort) => {
      const part = port.part("presence");
      if (part instanceof PresenceRecorder) part.record(line(input));
    },
  };
}

/**
 * The field `name` of `input`, as text.
 */
function field(input: unknown, name: string): string {
  return String(Reflect.get(Object(input), name) ?? "");
}

declareCommands(
  "presence",
  [
    "board.block.react",
    "app.view.say",
    "app.view.summon",
    "app.view.follow",
    "app.view.follow_again",
    "app.view.unfollow",
    "app.view.release",
    "app.view.not_now",
    "app.view.stay_here",
    "app.view.float_emoji",
    "app.view.emoji_picker",
  ],
  ["board.presence."],
);

composePage([{
  plugin: "presence",
  commands: {
    plugin: "presence",
    commands: [
      standIn(
        "app.view.float_emoji",
        "Float an emoji",
        FLOAT,
        FLOATING_EMOJI.map((emoji, index) => ({
          keys: String(index + 1),
          when: "board",
          input: { emoji },
        })),
      ),
      standIn("app.view.emoji_picker", "Emoji picker", NOTHING, [{
        keys: "Shift+E",
        when: "board",
      }]),
      standIn("app.view.say", "Chat at the cursor", SAY, [{ keys: "/", when: "board" }]),
    ],
  },
  handlers: {
    "app.view.float_emoji": recorded((input) => `float ${field(input, "emoji")}`),
    "app.view.emoji_picker": recorded(() => "emoji picker toggled"),
    "app.view.say": recorded((input) =>
      field(input, "text") === "" ? "open chat" : `say ${field(input, "text")}`
    ),
  },
}]);
