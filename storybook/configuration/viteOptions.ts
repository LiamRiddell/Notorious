/**
 * @module
 * Changes to Vite's options that keep what Storybook set: Vite's options are read as plain
 * objects of unknown fields, since Storybook fills them and the scripts do not own their shape.
 * Storybook reads this file in its own process, from main.ts, so it imports only a type.
 */
import type { ViteAlias } from "./workspaceResolver.ts";

/**
 * `value` when it is an object, so its fields can be spread into new options, or an empty
 * object when Storybook set nothing there (or something that is not options).
 */
export function optionsObject(value: unknown): object {
  return typeof value === "object" && value !== null ? value : {};
}

/**
 * Vite's `resolve` options with more aliases before the ones Storybook set, whichever of
 * Vite's two alias shapes (a list, or an object of names) it used.
 */
export function withAliases(
  resolve: unknown,
  aliases: readonly ViteAlias[],
): Record<string, unknown> {
  const options = optionsObject(resolve);
  const existing: unknown = Reflect.get(options, "alias");
  const listed = Array.isArray(existing)
    ? existing
    : typeof existing === "object" && existing !== null
    ? Object.entries(existing).map(([find, replacement]) => ({
      find,
      replacement,
    }))
    : [];
  return { ...options, alias: [...aliases, ...listed] };
}

/**
 * Vite's `optimizeDeps` options with `names` added to the dependencies it prepares before the first
 * page loads, whichever it already listed. A dependency Vite finds only while a run is going
 * makes it rebuild its prepared bundle and reload the page, which cancels the module being
 * imported at that moment ("Failed to fetch dynamically imported module").
 */
export function withPrepared(
  optimizeDeps: unknown,
  names: readonly string[],
): Record<string, unknown> {
  const options = optionsObject(optimizeDeps);
  const existing: unknown = Reflect.get(options, "include");
  const listed = Array.isArray(existing)
    ? existing.filter((name): name is string => typeof name === "string")
    : [];
  return { ...options, include: [...new Set([...listed, ...names])] };
}
