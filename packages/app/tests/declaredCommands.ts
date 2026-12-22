/**
 * @module
 * The commands a plugin package declares in its model entry (#1717, ADR-0406 §4), joined into a
 * page test's process for a stand-in that composes that plugin's commands. Since the commands a
 * plugin owns ride in its package's model entry, `pluginOfCommand` names no owner until a part
 * declaring them joins, and the page refuses a command no plugin owns. The app's tests import no
 * plugin package, so each command stand-in declares the names its plugin's `model.ts` declares.
 * A test that imported `#every-plugin-model` first has the package's own declaration already,
 * and then nothing joins here. The packages' own lists are proved against what they hand in by
 * `apps/desktop/plugins/tests/composition.test.ts`.
 */
import { assertEquals } from "@std/assert";
import { joinModelParts } from "@notorious/model/plugin";
import { declarationOf } from "@notorious/plugins";

/**
 * Joins a declaration of `plugin` owning `names`, `prefixes` and the block kinds `blockKinds`,
 * unless one has joined already. A kind's view is composed only for the plugin that owns its kind.
 */
export function declareCommands(
  plugin: string,
  names: readonly string[],
  prefixes: readonly string[] = [],
  blockKinds: readonly string[] = [],
): void {
  if (declarationOf(plugin) !== undefined) return;
  const part = {
    plugin,
    release: "0.15.0",
    version: 1,
    blockKinds,
    commands: { names, prefixes },
    kinds: [],
    migrations: [],
  };
  assertEquals(joinModelParts([part]), [], plugin);
}
