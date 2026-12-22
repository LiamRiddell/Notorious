/**
 * @module
 * The app's key map, made when the page loads: every key the registered commands declare, with the
 * tool keys the rail's slots declare (#156, ADR-0051). Building it checks every key, so a clash
 * between two commands, or between a command and a kind's tool, stops the page loading in every
 * build, and a unit test fails on it first. It is made again when a plugin package's commands or
 * view join, as the page is composed and before the first draw, so a plugin's keys are bound and a
 * kind's tool key from a plugin is bound as a shared kind's is (ADR-0364 addendum); composing
 * checks a kind's key first and refuses a view whose key would clash.
 */
import { onViewsJoined } from "../blocks/registry.ts";
import { onCommandsJoined } from "../plugins/commandsJoined.ts";
import { PAGE_REGISTRY } from "../pageCommands/pageCommands.ts";
import { type CommandRegistry, type NamedBinding, NUMBERED_SLOTS } from "@notorious/commands";
import { RAIL_SLOTS, slotBindings } from "../toolSlots.ts";
import { KeyMap } from "./keyMap.ts";

/**
 * The rail's number keys, as the reference whiteboard's (fiveStars 02): 1 to 9 pick the tool in
 * that place of the person's rail through `app.tool.slot`, each digit only while no registered
 * command holds it. The floating emoji's 1 to 8 belong to reactions, held in the alpha until 0.56.0
 * (#1922): while they are held their commands leave the registry and the digits are the rail's;
 * once reactions return they take them back, until they are given keys of their own.
 */
export function railNumberBindings(registry: CommandRegistry = PAGE_REGISTRY): NamedBinding[] {
  const taken = new Set(registry.bindings().map(({ binding }) => binding.keys));
  return Array.from({ length: NUMBERED_SLOTS }, (_, at) => at + 1)
    .filter((place) => !taken.has(String(place)))
    .map((place) => ({
      command: "app.tool.slot",
      binding: { keys: String(place), when: "board", input: { place } },
    }));
}

/**
 * The key map of the registry's commands, `slots`' tools and the rail's number keys.
 */
export function appKeyMap(slots: typeof RAIL_SLOTS = RAIL_SLOTS): KeyMap {
  return KeyMap.from(PAGE_REGISTRY, [...slotBindings(slots), ...railNumberBindings()]);
}

/**
 * The board's keys. Every importer reads the latest, since a module's binding is live.
 */
export let APP_KEY_MAP: KeyMap = appKeyMap();

// After the rail's slots, which listened first when their module loaded.
onViewsJoined(() => {
  APP_KEY_MAP = appKeyMap();
});
onCommandsJoined(() => {
  APP_KEY_MAP = appKeyMap();
});
// A plugin or a held feature turned on or off changes which keys are free for the rail's digits.
PAGE_REGISTRY.onChange(() => {
  APP_KEY_MAP = appKeyMap();
});
