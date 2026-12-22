/**
 * @module
 * Stand-ins for the AI agent plugin's chat view commands (`app.chat.toggle` with Ctrl+J,
 * `app.chat.open` and `app.chat.send`), which its package declares and the app composes
 * (`@notorious/plugin-ai-agent`, ADR-0382). No package under `packages/` imports a plugin package,
 * so the app's tests of the shared surfaces that name these commands (the key map, the shortcut
 * sheet, the main menu, the palette) compose these instead. Each runs on the recording port's
 * `ChatRecorder`; the plugin's own commands and handlers are tested in its package.
 */
import { declareCommands } from "./declaredCommands.ts";
import { object, oneOf, optional, type Schema, text, type ViewCommand } from "@notorious/commands";
import { composePage } from "../src/plugins/pageComposition.ts";
import type { PluginHandler, PluginPort } from "../src/plugins/pagePlugin.ts";
import { ChatRecorder } from "./recordingPort.ts";

const OPEN = object({
  shape: optional(oneOf(["bar", "floating", "docked", "full_screen"], "The shape to open in")),
});
const SEND = object({ text: text({ min: 1, max: 4_000 }) });
const NOTHING = object({});

/**
 * A view command standing in for `name`.
 */
function standIn<Input>(
  name: string,
  title: string,
  input: Schema<Input>,
  ctrlJ = false,
): ViewCommand<Input> {
  return {
    kind: "view",
    name,
    title,
    description: `Stands in for ${name}.`,
    effect: "write",
    input,
    ...(ctrlJ ? { keys: [{ keys: "Ctrl+J", when: "always" }] } : {}),
  };
}

/**
 * The recording part of `port`, or none.
 */
function recorder(port: PluginPort): ChatRecorder | null {
  const part = port.part("aiAgent");
  return part instanceof ChatRecorder ? part : null;
}

/**
 * The stand-ins' handlers, each asking the recorder.
 */
const HANDLERS: Readonly<Record<string, PluginHandler>> = {
  "app.chat.toggle": { run: (_, port) => recorder(port)?.toggle() },
  "app.chat.open": {
    run: (input, port) => {
      const shape: unknown = Reflect.get(Object(input), "shape");
      recorder(port)?.open(typeof shape === "string" ? shape : "default");
    },
  },
  "app.chat.send": {
    run: (input, port) => recorder(port)?.send(String(Reflect.get(Object(input), "text"))),
  },
};

declareCommands(
  "aiAgent",
  ["app.chat.toggle", "app.chat.open", "app.chat.send", "app.agent.run", "app.agent.run.stop"],
  ["app.provider.", "app.model.", "app.agent.model.", "app.keys."],
);

composePage([{
  plugin: "aiAgent",
  commands: {
    plugin: "aiAgent",
    commands: [
      standIn("app.chat.toggle", "Agent chat", NOTHING, true),
      standIn("app.chat.open", "Open the agent chat", OPEN),
      standIn("app.chat.send", "Send to the agent chat", SEND),
    ],
  },
  handlers: HANDLERS,
}]);
