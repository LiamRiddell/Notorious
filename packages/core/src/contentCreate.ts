/**
 * @module
 * A new table made with its own dataset by a person's run (#1668, ADR-0477): a command that
 * declares `contentCreate` and whose input asks for it (`board.table.add` asking for its dataset) is not
 * planned on the board. The core makes the new content document from the command's first content
 * in the vault worker (`vault.content.accept`, which reads the value as the type's own before it
 * writes anything), then runs the block's add and its pointer in its place, vouching for the new
 * asset in the run's grants so the pointer gate takes it. The block and its dataset are one
 * change on the board; the dataset is made first, so a run the board refuses leaves a document no
 * block points at, as a refused paste does, and an undo takes the block back and leaves the
 * document, which a redo points at again.
 *
 * It is refused by name, with nothing made, when the plugin that owns the type is off
 * (`not_allowed`), the command cannot make its content from the input (the command's own
 * refusal), or the run would vouch for more contents than a run may (`too_large`). An input the
 * command's schema does not read is left for the board to refuse by name.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Core
 *   participant Vault as Vault worker
 *   participant Board as Board actor
 *   Page->>Core: run board.table.add { dataset: true }
 *   Core->>Core: the command's contentCreate makes the block and the value
 *   Core->>Vault: vault.content.accept(type, value)
 *   Vault-->>Core: the new asset
 *   Core->>Board: run board.block.add, board.block.point, grant
 * ```
 */
import { type Command, CommandError } from "@notorious/commands";
import type { CommandCall } from "@notorious/protocol";
import { MAX_POINTER_GRANTS, type PointerGrant } from "@notorious/protocol/contentPointer";
import { isNotoriousError } from "@notorious/validation/errors";
import { contentPluginOf } from "./contentPointers.ts";
import type { PastedContent } from "./contentPaste.ts";

/**
 * What a run needs to make new content: whether a plugin is on, and the vault of the board making
 * a document from a plain value, answering the new asset.
 */
export interface CreateContentParts {
  enabled(owner: string): boolean;
  create(
    board: string,
    type: string,
    version: number,
    json: string,
    entries: number,
    name: string,
  ): Promise<{ readonly asset: string; readonly type: string }>;
}

/**
 * How the run reads a command by name, as the registry does.
 */
export type CommandLookup = (name: string) => Command | undefined;

/**
 * How many entries a plain value holds: each key of a map, each item of a list.
 */
function entriesOf(value: Readonly<Record<string, unknown>>): number {
  let entries = 0;
  for (const root of Object.values(value)) {
    if (Array.isArray(root)) entries += root.length;
    else if (typeof root === "object" && root !== null) entries += Object.keys(root).length;
    else if (typeof root === "string" && root !== "") entries += 1;
  }
  return entries;
}

/**
 * The refusal of a call the run cannot make content for.
 */
function refuse(code: "not_allowed" | "too_large" | "invalid", message: string): PastedContent {
  return { ok: false, code, message };
}

/**
 * Makes the document and the block's two calls for one call that asks for new content, answering
 * them with the grant that vouches for the asset, or null when the call asks for none.
 */
async function createFor(
  parts: CreateContentParts,
  lookup: CommandLookup,
  board: string,
  call: CommandCall,
  room: number,
): Promise<
  | { readonly calls: readonly CommandCall[]; readonly grant: PointerGrant }
  | PastedContent
  | null
> {
  const command = lookup(call.command);
  if (command?.kind !== "edit" || command.contentCreate === undefined) return null;
  const route = command.contentCreate;
  // An input the schema does not read is the board's to refuse by name.
  let input: unknown;
  try {
    input = command.input.read(call.input, "input");
  } catch (error) {
    if (isNotoriousError(error)) return null;
    throw error;
  }
  if (!route.when(input)) return null;
  if (room <= 0) {
    return refuse("too_large", `a run vouches for at most ${MAX_POINTER_GRANTS} contents`);
  }
  const plugin = contentPluginOf(route.type, parts.enabled);
  if (plugin === null) return refuse("not_allowed", "no plugin here that is on makes that content");
  let made: ReturnType<typeof route.make>;
  try {
    made = route.make(input);
  } catch (error) {
    if (error instanceof CommandError) {
      const code = error.reason === "too_large" ? "too_large" : "invalid";
      return refuse(code, error.message);
    }
    throw error;
  }
  const json = JSON.stringify(made.value);
  try {
    const asset = await parts.create(
      board,
      route.type,
      plugin.installed,
      json,
      entriesOf(made.value),
      made.name,
    );
    const calls: CommandCall[] = [
      { command: "board.block.add", input: { block: made.block } },
      { command: "board.block.point", input: { id: made.block.id, asset: asset.asset } },
    ];
    return { calls, grant: { asset: asset.asset, type: asset.type } };
  } catch (error) {
    if (!isNotoriousError(error)) throw error;
    return refuse("invalid", error.message);
  }
}

/**
 * Makes a new content document for each call of the run that asks for one and swaps that call for
 * its block's add and pointer, handing the run the grants that vouch for the assets. Calls that
 * ask for none pass untouched, and so does a run with none.
 */
export async function resolveCreatedContent(
  parts: CreateContentParts,
  lookup: CommandLookup,
  board: string,
  commands: readonly CommandCall[],
  grants: readonly PointerGrant[],
): Promise<PastedContent> {
  const resolved: CommandCall[] = [];
  const vouched: PointerGrant[] = [...grants];
  for (const call of commands) {
    const made = await createFor(parts, lookup, board, call, MAX_POINTER_GRANTS - vouched.length);
    if (made === null) resolved.push(call);
    else if ("ok" in made) return made;
    else {
      resolved.push(...made.calls);
      vouched.push(made.grant);
    }
  }
  return { ok: true, commands: resolved, grants: vouched };
}
