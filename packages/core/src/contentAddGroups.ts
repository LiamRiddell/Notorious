/**
 * @module
 * Which content an agent may make through `vault.content.add` (#1677, #2121, ADR-0361): the
 * content of a plugin whose group its scope reaches, as a read of that content already requires
 * (`agentContentReads.ts`) and a plugin's own command on it does (`agentContentWrites.ts`). A scope
 * with command groups that leaves out the type's owner is refused before the core makes the
 * document or the block, so no agent writes the data of a plugin it may not read.
 */
import { ownField } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import { contentPluginOf } from "./contentPointers.ts";

/**
 * The most characters of a content type the refusal repeats.
 */
const SHOWN_TYPE = 72;

/**
 * Refuses `vault.content.add` of a type whose owner the agent's `groups` do not reach. Does
 * nothing for another command, for an agent with every group (`null`), or for a type no plugin
 * here owns (the add refuses that by its own words, before anything is written).
 */
export function refuseContentOutsideGroups(
  name: string,
  input: unknown,
  groups: readonly string[] | null,
): void {
  if (name !== "vault.content.add" || groups === null) return;
  const type = ownField(input, "type");
  const plugin = typeof type === "string" ? contentPluginOf(type, () => true) : null;
  if (plugin === null || groups.includes(plugin.owner)) return;
  throw new InvalidOperationError({
    message: `you may not make content of the ${plugin.owner} plugin: ${
      String(type).slice(0, SHOWN_TYPE)
    }`,
    context: { what: "agent" },
  });
}
