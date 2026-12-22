/**
 * @module
 * The vault's brand colors as the core changes them (#221, ADR-0182): the four commands that add,
 * rename, remove and move one, each sent to the vault's worker, which keeps them in the vault's
 * tree. The person's windows read them in the app snapshot (`vault.brandColors`); an agent is
 * answered the colors alone, never the app, which names the person's folders.
 *
 * ```mermaid
 * flowchart LR
 *   COMMAND["vault.brand.color.*"] --> THREAD["VaultThread: one vault message"]
 *   THREAD --> TREE["The vault's tree: brandColors"]
 *   THREAD -->|"the colors as they now are"| ANSWER["The page: the app; an agent: brandColors"]
 * ```
 */
import { NotFoundError } from "@notorious/validation/errors";
import type { BrandColor } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import type { VaultThread } from "./vaultThread.ts";

/**
 * The commands that change the vault's brand colors.
 */
export const BRAND_COLOR_COMMANDS: ReadonlySet<string> = new Set([
  "vault.brand.color.add",
  "vault.brand.color.rename",
  "vault.brand.color.remove",
  "vault.brand.color.reorder",
]);

/**
 * Runs one brand color command on `thread`'s vault, with `input` already read through the
 * command's schema, and answers the colors as they now are. A color added with no id is given
 * one by `newId`, and one added with no `before` goes last.
 */
export function runBrandColorCommand(
  thread: VaultThread,
  name: string,
  input: unknown,
  newId: () => string,
): Promise<readonly BrandColor[]> {
  const given = (key: string) => {
    const value = ownField(input, key);
    return typeof value === "string" ? value : null;
  };
  const id = given("id") ?? "";
  switch (name) {
    case "vault.brand.color.add":
      return thread.addBrandColor(
        given("id") ?? newId(),
        given("name") ?? "",
        given("hex") ?? "",
        given("before"),
      );
    case "vault.brand.color.rename":
      return thread.renameBrandColor(id, given("name") ?? "");
    case "vault.brand.color.remove":
      return thread.removeBrandColor(id);
    case "vault.brand.color.reorder":
      return thread.reorderBrandColor(id, given("before"));
    default:
      // Only the commands above reach here from the registry; any other name is refused by name.
      return Promise.reject(
        new NotFoundError({
          message: `${name.slice(0, 64)} is not a brand color command`,
          context: { what: "command" },
        }),
      );
  }
}
