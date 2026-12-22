/**
 * @module
 * The plugin host of one process (ADR-0357): which plugins are on, who set each switch, which
 * block kinds are shown, and the code each plugin hands in to register what its manifest names.
 * The core keeps one host and the page keeps one; the core's is the truth, and the page's is
 * replaced from each app snapshot it receives.
 *
 * A plugin's state is the first of three that says something: the developer's environment value
 * (which pins it, and Labs shows it locked), the choice the person made in Labs, and the build's
 * default, and it is on only while every plugin it depends on is on. A core plugin is always on.
 * Every lookup by an id that came from outside goes through a `Map`, so `__proto__` or a
 * look-alike spelling is no plugin, and an id that is no plugin is off.
 *
 * An unreleased plugin is held back (ADR-0403): it is off whatever the three sources say, `set`
 * refuses it, the environment value does not pin it, and the snapshot names it under `unreleased`.
 * Only the developer switch (`openUnreleased`, which a development run alone sets) opens it, and
 * then it is switched as any other plugin is.
 *
 * A feature inside a plugin that ships can be held back the same way (ADR-0421): it is on only
 * while its plugin is on and it is not held, nothing a person, an agent or the environment says
 * opens it, and the snapshot names it under `features.unreleased`. The same developer switch
 * opens it. A feature has no switch of its own: it follows its plugin.
 *
 * A plugin's code joins with `contribute`: its `enable` registers its commands, views and the
 * rest, its `disable` takes them out again, and the host calls them in the table's order as a
 * switch changes, with no restart. A held feature's commands join with `contributeFeature`, so
 * they are registered only while the feature is on. A contribution that throws is reported and
 * the plugin stays off; it never stops the other plugins or the app.
 *
 * ```mermaid
 * flowchart LR
 *   TABLE["Manifests: defaults, kinds, dependencies"] --> HOST["PluginHost"]
 *   FEATURES["Feature table: held features"] --> HOST
 *   STORED["Labs: the device's choices"] --> HOST
 *   ENVIRONMENT["NOTORIOUS_PLUGINS"] --> HOST
 *   HOST -->|"enable, disable"| CONTRIBUTION["A plugin's code:<br/>registers commands, views, tools"]
 *   HOST -->|"feature on: enable"| FEATURE["A feature's commands"]
 *   CONTRIBUTION --> REGISTRY["Command registry"]
 *   FEATURE --> REGISTRY
 *   REGISTRY --> UI["Palette, keys, rail, menus"]
 *   REGISTRY --> MCP["MCP tool list"]
 *   HOST -->|"isKindEnabled"| VIEWS["Block views and drawings"]
 * ```
 */
import { isUnreleased, type PluginId, pluginOf, PLUGINS } from "./pluginTable.ts";
import {
  type FeatureManifest,
  featureOf,
  featureOfChoice,
  featureOfCommand,
  FEATURES,
  isFeatureUnreleased,
} from "./featureTable.ts";
import { pluginOfKind } from "./pluginDeclarations.ts";
import type { PluginOverrides } from "./pluginOverrides.ts";

/**
 * What a change to the plugins says: the plugins whose state changed, in the table's order, and
 * the features whose state or hold changed when any did (ADR-0421).
 */
export interface PluginChange {
  readonly changed: readonly PluginId[];
  readonly features?: readonly string[];
}

/**
 * Who hears of a change.
 */
export type PluginListener = (change: PluginChange) => void;

/**
 * The plugins as the page is told them: each plugin's state by id, and the ids the developer's
 * environment value pins.
 */
export interface PluginSnapshot {
  readonly enabled: Readonly<Record<string, boolean>>;
  readonly pinned: readonly string[];
  /**
   * The plugins something open on this device needs on, which no switch, choice or environment
   * value turns off: the encryption plugin while an encrypted vault is open (ADR-0362).
   */
  readonly required: readonly string[];
  /**
   * The unreleased plugins this host holds back (ADR-0403): off, missing from Labs, and drawn on a
   * board as a feature that is not released yet. Empty when the developer switch opens them.
   */
  readonly unreleased: readonly string[];
  /**
   * The features inside released plugins this host holds back (ADR-0421): their commands are not
   * registered and the page drops their rows. Empty when the developer switch opens them.
   */
  readonly features: { readonly unreleased: readonly string[] };
}

/**
 * The code a plugin hands the host. `enable` registers everything the plugin adds and `disable`
 * takes it all out; each runs when the plugin's state changes, and `enable` also runs at once
 * when the plugin is on as its code joins. Both must leave nothing behind and be safe to call
 * again.
 */
export interface PluginContribution {
  enable(): void;
  disable(): void;
}

/**
 * Where a host starts.
 */
export interface PluginHostOptions {
  /**
   * The choices the person made on this device.
   */
  readonly stored?: PluginOverrides;
  /**
   * The plugins the developer's environment value sets.
   */
  readonly environment?: PluginOverrides;
  /**
   * Start every optional plugin on instead of at its manifest's default: for a process that is not
   * the shipped app (a test, a tool). A choice or an environment value still wins.
   */
  readonly everyPluginOn?: boolean;
  /**
   * The developer switch (ADR-0403, ADR-0421): true opens the unreleased plugins, so each is
   * switched as any other plugin is, and the held features, so each follows its plugin, for a
   * development run and the tests that build one. Left out, every unreleased plugin and feature is
   * held back. The shipped app never sets it.
   */
  readonly openUnreleased?: boolean;
  /**
   * Told when a plugin's contribution throws, with the plugin's id and what it threw; the core
   * hands it to the log. Without it a failure is kept for `failures` and nothing else.
   */
  readonly failed?: (id: PluginId, error: unknown) => void;
}

/**
 * The plugin host of one process.
 */
export class PluginHost {
  #stored: PluginOverrides;
  #environment: PluginOverrides;
  #required: ReadonlySet<PluginId> = new Set();
  #held: ReadonlySet<PluginId>;
  #heldFeatures: ReadonlySet<string>;
  #outdated: ReadonlySet<PluginId> = new Set();
  #effective = new Map<PluginId, boolean>();
  #featuresOn = new Map<string, boolean>();
  readonly #listeners = new Set<PluginListener>();
  readonly #contributions = new Map<PluginId, PluginContribution[]>();
  readonly #featureContributions = new Map<string, PluginContribution[]>();
  readonly #running = new Set<PluginContribution>();
  readonly #failures = new Map<PluginId, unknown>();
  readonly #failed: (id: PluginId, error: unknown) => void;
  readonly #everyPluginOn: boolean;
  #version = 0;

  constructor(options: PluginHostOptions = {}) {
    this.#stored = options.stored ?? new Map();
    this.#environment = options.environment ?? new Map();
    this.#failed = options.failed ?? (() => {});
    this.#everyPluginOn = options.everyPluginOn === true;
    this.#held = options.openUnreleased === true ? new Set() : new Set(
      PLUGINS.filter((plugin) => plugin.availability === "unreleased").map((plugin) => plugin.id),
    );
    this.#heldFeatures = options.openUnreleased === true ? new Set() : new Set(
      FEATURES.filter((feature) => feature.release === "unreleased").map((feature) => feature.id),
    );
    this.#effective = this.#resolve();
    this.#featuresOn = this.#resolveFeatures();
  }

  /**
   * A number that grows with every change, for a cache to tell it is stale.
   */
  get version(): number {
    return this.#version;
  }

  /**
   * Whether a plugin is on. An id that is no plugin is off.
   */
  isEnabled(id: unknown): boolean {
    const plugin = pluginOf(id);
    return plugin !== undefined && this.#effective.get(plugin.id) === true;
  }

  /**
   * Whether blocks of a kind are shown and made: true for a kind no plugin owns (a basic) and
   * for a kind whose plugin is on. Anything that is no kind's name is true too, since this
   * answers only for kinds a plugin owns; a caller that must refuse unknown kinds checks the
   * kind itself. Resolve a kind once and keep the answer until `version` changes, never per
   * block per frame.
   */
  isKindEnabled(kind: unknown): boolean {
    const owner = pluginOfKind(kind);
    return owner === undefined || this.#effective.get(owner) === true;
  }

  /**
   * Whether the developer's environment value sets the plugin, so Labs cannot change it.
   */
  isPinned(id: unknown): boolean {
    const plugin = pluginOf(id);
    return plugin !== undefined && this.#environment.has(plugin.id) && !this.#held.has(plugin.id);
  }

  /**
   * Whether the plugin is held back as unreleased (ADR-0403), so nothing turns it on here.
   */
  isHeld(id: unknown): boolean {
    const plugin = pluginOf(id);
    return plugin !== undefined && this.#held.has(plugin.id);
  }

  /**
   * Replaces the unreleased plugins held back, as the page hears them from the core's snapshot.
   * Only a plugin whose manifest says `unreleased` can be held, so a name that is a released
   * plugin's, or no plugin's, holds nothing back.
   */
  replaceHeld(held: Iterable<string>): void {
    const next = new Set<PluginId>();
    for (const id of held) {
      const plugin = pluginOf(id);
      if (plugin !== undefined && isUnreleased(plugin.id)) next.add(plugin.id);
    }
    const moved = PLUGINS.filter((plugin) => next.has(plugin.id) !== this.#held.has(plugin.id))
      .map((plugin) => plugin.id);
    if (moved.length === 0) return;
    this.#held = next;
    if (this.#settle()) return;
    // A placeholder's words follow the held plugins even when no plugin changed state.
    this.#version += 1;
    this.#tell(moved, []);
  }

  /**
   * Whether the plugin runs below its open vault's floor on this device (ADR-0408 §2), so its
   * blocks are read-only placeholders that ask for the update. An id that is no plugin is not.
   */
  isOutdated(id: unknown): boolean {
    const plugin = pluginOf(id);
    return plugin !== undefined && this.#outdated.has(plugin.id);
  }

  /**
   * Whether blocks of `kind` are below the vault's floor: its plugin is outdated. A kind no
   * plugin owns, and anything that is no kind's name, is not.
   */
  isKindOutdated(kind: unknown): boolean {
    const owner = pluginOfKind(kind);
    return owner !== undefined && this.#outdated.has(owner);
  }

  /**
   * Replaces the plugins below the open vault's floor, as the page hears them from the core's
   * snapshot (ADR-0408 §2). The core is the truth: the page never works them out from a block.
   * A name that is no plugin's is left out. Listeners hear a change only when the set changed.
   */
  replaceOutdated(outdated: Iterable<string>): void {
    const next = new Set<PluginId>();
    for (const id of outdated) {
      const plugin = pluginOf(id);
      if (plugin !== undefined) next.add(plugin.id);
    }
    const moved = PLUGINS.filter((plugin) => next.has(plugin.id) !== this.#outdated.has(plugin.id))
      .map((plugin) => plugin.id);
    if (moved.length === 0) return;
    this.#outdated = next;
    // A placeholder's words follow the floors even when no plugin changed state.
    this.#version += 1;
    this.#tell(moved, []);
  }

  /**
   * Whether a feature is on (ADR-0421): its plugin is on and it is not held back. An id that is no
   * feature is off.
   */
  isFeatureOn(id: unknown): boolean {
    const feature = featureOf(id);
    return feature !== undefined && this.#featuresOn.get(feature.id) === true;
  }

  /**
   * Whether a feature is held back as unreleased (ADR-0421), so nothing turns it on here.
   */
  isFeatureHeld(id: unknown): boolean {
    const feature = featureOf(id);
    return feature !== undefined && this.#heldFeatures.has(feature.id);
  }

  /**
   * The held feature that keeps a command out of the registry, by the command's name or its MCP
   * tool's name, or undefined when no held feature owns it.
   */
  heldFeatureOfCommand(name: unknown): FeatureManifest | undefined {
    const feature = featureOfCommand(name);
    return feature !== undefined && this.#heldFeatures.has(feature.id) ? feature : undefined;
  }

  /**
   * Whether a command may be offered as far as the features say: no feature owns it, or its
   * feature is on.
   */
  isCommandFeatureOn(name: unknown): boolean {
    const feature = featureOfCommand(name);
    return feature === undefined || this.#featuresOn.get(feature.id) === true;
  }

  /**
   * Whether a choice that is not a command (a shape outline, a flyout row) may be offered: no
   * feature owns it, or its feature is on.
   */
  isChoiceOn(choice: unknown): boolean {
    const feature = featureOfChoice(choice);
    return feature === undefined || this.#featuresOn.get(feature.id) === true;
  }

  /**
   * Replaces the features held back, as the page hears them from the core's snapshot. Only a
   * feature whose row says `unreleased` can be held, so a name that is no such feature's holds
   * nothing back.
   */
  replaceHeldFeatures(held: Iterable<string>): void {
    const next = new Set<string>();
    for (const id of held) {
      if (isFeatureUnreleased(id)) next.add(id);
    }
    const moved = FEATURES.filter((feature) =>
      next.has(feature.id) !== this.#heldFeatures.has(feature.id)
    ).map((feature) => feature.id);
    if (moved.length === 0) return;
    this.#heldFeatures = next;
    if (this.#settle()) return;
    // A held feature whose plugin was off changes no state, and the rows still follow the hold.
    this.#version += 1;
    this.#tell([], moved);
  }

  /**
   * Joins the code of one feature: its commands, registered only while the feature is on. Answers
   * how to withdraw it. An id that is no feature joins nothing and answers a withdrawal that does
   * nothing.
   */
  contributeFeature(id: string, contribution: PluginContribution): () => void {
    const feature = featureOf(id);
    if (feature === undefined) return () => {};
    const joined = this.#featureContributions.get(feature.id) ?? [];
    this.#featureContributions.set(feature.id, [...joined, contribution]);
    if (this.#featuresOn.get(feature.id) === true) this.#start(feature.plugin, contribution);
    return () => {
      this.#featureContributions.set(
        feature.id,
        (this.#featureContributions.get(feature.id) ?? []).filter((one) => one !== contribution),
      );
      this.#stop(feature.plugin, contribution);
    };
  }

  /**
   * The choices the person made on this device, as they stand.
   */
  get stored(): PluginOverrides {
    return this.#stored;
  }

  /**
   * The plugins whose contribution threw when it ran, with what it threw.
   */
  get failures(): ReadonlyMap<PluginId, unknown> {
    return this.#failures;
  }

  /**
   * Replaces the device's choices, as when the core reads them or the page hears them.
   */
  replaceStored(stored: PluginOverrides): void {
    this.#stored = stored;
    this.#settle();
  }

  /**
   * Replaces the environment's choices.
   */
  replaceEnvironment(environment: PluginOverrides): void {
    this.#environment = environment;
    this.#settle();
  }

  /**
   * Replaces the plugins something open needs on (ADR-0362): each is on whatever the device's
   * choice or the environment says, until it is no longer named. An id that is no plugin is left
   * out.
   */
  replaceRequired(required: Iterable<string>): void {
    const next = new Set<PluginId>();
    for (const id of required) {
      const plugin = pluginOf(id);
      if (plugin !== undefined) next.add(plugin.id);
    }
    const same = next.size === this.#required.size &&
      [...next].every((id) => this.#required.has(id));
    if (same) return;
    this.#required = next;
    this.#settle();
  }

  /**
   * Whether something open needs the plugin on, so it cannot be turned off now.
   */
  isRequired(id: unknown): boolean {
    const plugin = pluginOf(id);
    return plugin !== undefined && this.#required.has(plugin.id);
  }

  /**
   * Sets one plugin on this device: true or false, or null to go back to the default. An id that
   * is no plugin, a core plugin, a plugin held back as unreleased and a plugin the environment
   * pins change nothing and answer false. Answers true when the choice was taken.
   */
  set(id: unknown, enabled: boolean | null): boolean {
    const plugin = pluginOf(id);
    if (plugin === undefined || plugin.core || this.#held.has(plugin.id)) return false;
    if (this.#environment.has(plugin.id)) return false;
    if (enabled === false && this.#required.has(plugin.id)) return false;
    const next = new Map(this.#stored);
    if (enabled === null) next.delete(plugin.id);
    else next.set(plugin.id, enabled);
    this.replaceStored(next);
    return true;
  }

  /**
   * Joins a plugin's code. It is enabled at once when the plugin is on. Answers how to withdraw
   * it, which disables it when it was running. An id that is no plugin joins nothing.
   */
  contribute(id: PluginId, contribution: PluginContribution): () => void {
    const joined = this.#contributions.get(id) ?? [];
    this.#contributions.set(id, [...joined, contribution]);
    if (this.#effective.get(id) === true) this.#start(id, contribution);
    return () => {
      this.#contributions.set(
        id,
        (this.#contributions.get(id) ?? []).filter((one) => one !== contribution),
      );
      this.#stop(id, contribution);
    };
  }

  /**
   * The plugins for the page, frozen.
   */
  snapshot(): PluginSnapshot {
    const enabled: Record<string, boolean> = {};
    for (const plugin of PLUGINS) enabled[plugin.id] = this.#effective.get(plugin.id) === true;
    const pinned = PLUGINS.filter((plugin) => this.isPinned(plugin.id)).map((plugin) => plugin.id);
    const required = PLUGINS.filter((plugin) => this.#required.has(plugin.id)).map((one) => one.id);
    const unreleased = PLUGINS.filter((plugin) => this.#held.has(plugin.id)).map((one) => one.id);
    const features = FEATURES.filter((feature) => this.#heldFeatures.has(feature.id))
      .map((feature) => feature.id);
    return Object.freeze({
      enabled: Object.freeze(enabled),
      pinned: Object.freeze(pinned),
      required: Object.freeze(required),
      unreleased: Object.freeze(unreleased),
      features: Object.freeze({ unreleased: Object.freeze(features) }),
    });
  }

  /**
   * Calls `listener` after every change to a plugin's state; answers how to stop.
   */
  onChange(listener: PluginListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Every plugin's state from the three sources and the dependencies, in the table's order, so a
   * plugin's dependencies are settled before it.
   */
  #resolve(): Map<PluginId, boolean> {
    const effective = new Map<PluginId, boolean>();
    for (const plugin of PLUGINS) {
      // A plugin held back as unreleased hears none of the three sources (ADR-0403).
      const own = plugin.core ||
        (!this.#held.has(plugin.id) &&
          (this.#environment.get(plugin.id) ?? this.#stored.get(plugin.id) ??
            (this.#everyPluginOn || plugin.defaultOn)));
      // A plugin something open needs is on, whatever a choice or the environment says: the
      // encryption plugin, which is never held back, so an encrypted vault stays readable.
      const required = this.#required.has(plugin.id);
      effective.set(
        plugin.id,
        required || (own && plugin.dependsOn.every((need) => effective.get(need) === true)),
      );
    }
    return effective;
  }

  /**
   * Every feature's state: on while its plugin is on and it is not held back (ADR-0421).
   */
  #resolveFeatures(): Map<string, boolean> {
    return new Map(
      FEATURES.map((feature): [string, boolean] => [
        feature.id,
        !this.#heldFeatures.has(feature.id) && this.#effective.get(feature.plugin) === true,
      ]),
    );
  }

  /**
   * Runs a contribution's `enable`, keeping a failure for the plugin instead of throwing.
   */
  #start(id: PluginId, contribution: PluginContribution): void {
    if (this.#running.has(contribution)) return;
    try {
      contribution.enable();
      this.#running.add(contribution);
      this.#failures.delete(id);
    } catch (error) {
      // A plugin that cannot start stays off; it is told to the log and never stops the rest.
      this.#failures.set(id, error);
      this.#failed(id, error);
      this.#stop(id, contribution);
    }
  }

  /**
   * Runs a contribution's `disable` when it was running, or when its `enable` failed halfway.
   */
  #stop(id: PluginId, contribution: PluginContribution): void {
    this.#running.delete(contribution);
    try {
      contribution.disable();
    } catch (error) {
      this.#failures.set(id, error);
      this.#failed(id, error);
    }
  }

  /**
   * Resolves again, runs the contributions of the plugins that changed (the ones turned off in
   * reverse order, then the ones turned on in order), and tells the listeners. The state is whole
   * before any of it runs, so a contribution or a listener that reads a plugin sees the new
   * state; a listener that throws does not stop the others, and the first failure is thrown once
   * all have run. Answers whether a plugin changed.
   */
  #settle(): boolean {
    const before = this.#effective;
    const featuresBefore = this.#featuresOn;
    this.#effective = this.#resolve();
    this.#featuresOn = this.#resolveFeatures();
    const changed = PLUGINS.filter((plugin) =>
      before.get(plugin.id) !== this.#effective.get(plugin.id)
    ).map((plugin) => plugin.id);
    const features = FEATURES.filter((feature) =>
      featuresBefore.get(feature.id) !== this.#featuresOn.get(feature.id)
    );
    if (changed.length === 0 && features.length === 0) return false;
    this.#version += 1;
    // A feature goes before its plugin, and comes back after it.
    this.#runFeatures(features, false);
    for (const id of [...changed].reverse()) {
      if (this.#effective.get(id) === true) continue;
      for (const contribution of this.#contributions.get(id) ?? []) this.#stop(id, contribution);
    }
    for (const id of changed) {
      if (this.#effective.get(id) !== true) continue;
      for (const contribution of this.#contributions.get(id) ?? []) this.#start(id, contribution);
    }
    this.#runFeatures(features, true);
    this.#tell(changed, features.map((feature) => feature.id));
    return true;
  }

  /**
   * Stops the contributions of the features in `features` that went off, in reverse order, or
   * starts those of the ones that came on, in order.
   */
  #runFeatures(features: readonly FeatureManifest[], on: boolean): void {
    for (const feature of on ? features : [...features].reverse()) {
      if ((this.#featuresOn.get(feature.id) === true) !== on) continue;
      for (const contribution of this.#featureContributions.get(feature.id) ?? []) {
        if (on) this.#start(feature.plugin, contribution);
        else this.#stop(feature.plugin, contribution);
      }
    }
  }

  /**
   * Tells every listener, then throws the first failure. The features are named only when one
   * changed, so a plugin's change reads as it always has.
   */
  #tell(changed: readonly PluginId[], features: readonly string[]): void {
    const failures: unknown[] = [];
    const change: PluginChange = features.length === 0 ? { changed } : { changed, features };
    for (const listener of [...this.#listeners]) {
      try {
        listener(change);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) throw failures[0];
  }
}
