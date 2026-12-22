/**
 * @module
 * Stand-ins for the templates plugin's vault commands a gateway test lists and calls (ADR-0380):
 * the plugin package declares them and the app composes the core with it, but no package under
 * `packages/` imports a plugin, so a test of the gateway's scope rules hands its registry these,
 * one read and one write each for the vault's templates and its brand colors.
 */
import {
  type CommandPlugin,
  type CommandRegistry,
  createRegistry,
  object,
  text,
  type VaultCommand,
} from "@notorious/commands";

/**
 * A vault command named `name` with `effect`, taking `input`.
 */
function vault(
  name: string,
  effect: "read" | "write",
  input: VaultCommand["input"],
): VaultCommand {
  return { kind: "vault", name, title: name, description: name, effect, input };
}

/**
 * The stand-ins, owned by the templates plugin as the real ones are.
 */
export const TEMPLATE_STAND_INS: CommandPlugin = Object.freeze({
  plugin: "templates",
  commands: Object.freeze([
    vault("vault.template.list", "read", object({})),
    vault("vault.template.remove", "write", object({ template: text({ max: 64 }) })),
    vault("vault.brand.color.list", "read", object({})),
    vault("vault.brand.color.remove", "write", object({ id: text({ max: 64 }) })),
  ]),
});

/**
 * The shared commands and the stand-ins, as the app's composed core lists them.
 */
export function templateRegistry(): CommandRegistry {
  return createRegistry([TEMPLATE_STAND_INS]);
}
