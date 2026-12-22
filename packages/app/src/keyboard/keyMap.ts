/**
 * @module
 * The board's key map (#156, ADR-0051): every key a registered command declares, with the tool
 * keys the tool rail's slots declare, looked up by scope and chord. It is built once when the app
 * loads and refuses to be built with two meanings for one key in one scope, a chord that does not
 * read, a command that is not registered, an input the command does not take, or a key the
 * webview keeps for itself. Lookups go through a `Map`, so a key named `__proto__` finds nothing.
 */
import {
  checkedBindingInput,
  type Chord,
  chordId,
  chordLabel,
  type CommandRegistry,
  KeyBindingError,
  keyConflicts,
  type KeyPlatform,
  type KeyScope,
  type NamedBinding,
  parseChord,
  scopesOf,
} from "@notorious/commands";
import { RESERVED_WEBVIEW_KEYS } from "./webviewKeys.ts";

/**
 * One key in the map: the command it runs with its input, its chord, the scopes it applies in,
 * and whether holding it runs it again.
 */
export interface BoundKey {
  readonly command: string;
  readonly input: unknown;
  readonly chord: Chord;
  readonly scopes: readonly KeyScope[];
  readonly repeat: boolean;
  /**
   * The browser's own key, left to its clipboard event (KeyBinding.native).
   */
  readonly native: boolean;
  /**
   * The input field the one selected block's id fills when the key runs (KeyBinding.target).
   */
  readonly target?: string;
}

/**
 * The same input, compared by value: inputs are plain JSON.
 */
function sameInput(first: unknown, second: unknown): boolean {
  return JSON.stringify(first ?? {}) === JSON.stringify(second ?? {});
}

/**
 * Checks one binding against the registry: its command is registered and takes its input, and
 * its chord is not one the webview keeps. Throws a KeyBindingError.
 */
function checkBinding(registry: CommandRegistry | null, named: NamedBinding): Chord {
  const chord = parseChord(named.binding.keys);
  if (RESERVED_WEBVIEW_KEYS.has(chordId(chord))) {
    throw new KeyBindingError(`${named.command}: the webview keeps ${chordId(chord)}`);
  }
  if (registry === null) return chord;
  const command = registry.get(named.command);
  if (command === undefined) throw new KeyBindingError(`${named.command} is not registered`);
  try {
    command.input.read(checkedBindingInput(named.binding), "input");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new KeyBindingError(`${named.command}, ${named.binding.keys}: ${reason}`);
  }
  return chord;
}

/**
 * The board's keys.
 */
export class KeyMap {
  readonly #lookup = new Map<string, BoundKey>();
  readonly #byCommand = new Map<string, BoundKey[]>();

  /**
   * Builds the map from bindings, each checked against `registry` when one is given. Throws a
   * KeyBindingError naming every clash.
   */
  constructor(bindings: readonly NamedBinding[], registry: CommandRegistry | null = null) {
    const conflicts = keyConflicts(bindings);
    if (conflicts.length > 0) throw new KeyBindingError(`keys clash: ${conflicts.join("; ")}`);
    for (const named of bindings) {
      const chord = checkBinding(registry, named);
      const bound: BoundKey = {
        command: named.command,
        input: named.binding.input ?? {},
        chord,
        scopes: scopesOf(named.binding.when),
        repeat: named.binding.repeat === true,
        native: named.binding.native === true,
        ...(named.binding.target === undefined ? {} : { target: named.binding.target }),
      };
      for (const scope of bound.scopes) this.#lookup.set(`${scope} ${chordId(chord)}`, bound);
      const list = this.#byCommand.get(named.command) ?? [];
      list.push(bound);
      this.#byCommand.set(named.command, list);
    }
  }

  /**
   * The registry's keys and the extra ones (the tool rail's), in one map.
   */
  static from(registry: CommandRegistry, extra: readonly NamedBinding[] = []): KeyMap {
    return new KeyMap([...registry.bindings(), ...extra], registry);
  }

  /**
   * The key bound to a chord in a scope, or undefined.
   */
  find(scope: KeyScope, chord: string): BoundKey | undefined {
    return typeof chord === "string" ? this.#lookup.get(`${scope} ${chord}`) : undefined;
  }

  /**
   * The keys that run a command, with `input` when given (only that input's keys).
   */
  keysFor(command: string, input?: unknown): readonly BoundKey[] {
    const all = this.#byCommand.get(command) ?? [];
    return input === undefined ? all : all.filter((bound) => sameInput(bound.input, input));
  }

  /**
   * The first key that runs a command with an input, as the kit's key caps read it, or
   * undefined when none does.
   */
  label(command: string, input?: unknown, platform: KeyPlatform = "windows"): string | undefined {
    const first = this.keysFor(command, input)[0];
    return first === undefined ? undefined : chordLabel(first.chord, platform);
  }

  /**
   * Every key, once each.
   */
  all(): BoundKey[] {
    return [...this.#byCommand.values()].flat();
  }
}
