/**
 * @module
 * The vault's style presets as the core keeps them (#223, ADR-0233): the commands that save,
 * rename and remove one, each sent to the vault's worker, which keeps them in the vault's tree,
 * and the one that lists them. The person's windows read them in the app snapshot
 * (`vault.stylePresets`); an agent is answered the presets alone, never the app, which names the
 * person's folders. Applying a preset is pasting its style with `board.style.paste`, which the
 * board actor runs, so it is undone like any edit.
 *
 * ```mermaid
 * flowchart LR
 *   COMMAND["vault.style.preset.*"] --> THREAD["VaultThread: one vault message"]
 *   THREAD --> TREE["The vault's tree: stylePresets"]
 *   THREAD -->|"the presets as they now are"| ANSWER["The page: the app; an agent: stylePresets"]
 * ```
 */
import { NotFoundError } from "@notorious/validation/errors";
import type { StylePreset } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import type { VaultThread } from "./vaultThread.ts";

/**
 * The commands about the vault's style presets.
 */
export const STYLE_PRESET_COMMANDS: ReadonlySet<string> = new Set([
  "vault.style.preset.list",
  "vault.style.preset.save",
  "vault.style.preset.rename",
  "vault.style.preset.remove",
]);

/**
 * Runs one style preset command on `thread`'s vault, with `input` already read through the
 * command's schema, and answers the presets as they now are. A preset saved with no id is given
 * one by `newId`.
 */
export function runStylePresetCommand(
  thread: VaultThread,
  name: string,
  input: unknown,
  newId: () => string,
): Promise<readonly StylePreset[]> {
  const given = (key: string) => {
    const value = ownField(input, key);
    return typeof value === "string" ? value : null;
  };
  switch (name) {
    case "vault.style.preset.list":
      return Promise.resolve(thread.stylePresets);
    case "vault.style.preset.save":
      return thread.saveStylePreset(
        given("id") ?? newId(),
        given("name") ?? "",
        given("kind") ?? "",
        ownField(input, "style"),
      );
    case "vault.style.preset.rename":
      return thread.renameStylePreset(given("id") ?? "", given("name") ?? "");
    case "vault.style.preset.remove":
      return thread.removeStylePreset(given("id") ?? "");
    default:
      // Only the commands above reach here from the registry; any other name is refused by name.
      return Promise.reject(
        new NotFoundError({
          message: `${name.slice(0, 64)} is not a style preset command`,
          context: { what: "command" },
        }),
      );
  }
}
