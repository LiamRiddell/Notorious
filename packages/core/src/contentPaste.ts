/**
 * @module
 * A paste of pointed blocks makes new content, never a second pointer (#1674, ADR-0438 addendum).
 * A copy carries a pointed block's reference (`content: { asset }`, the vault named by the
 * fragment's `origin.board`), because the page holds no dataset. When the person's run holds a
 * `board.blocks.paste` of such a fragment, the core makes a new document for each distinct asset
 * from its source's value in the vault worker (`vault.content.copy`), hands the paste the new
 * assets (`pointers`) and vouches for them in the run's grants, so the pointer gate takes them.
 * The fragment's own pointer is never kept, so a copy and its source change apart, and the
 * source's history, which may hold deleted text, never travels. A copy from a board of another
 * open vault travels as its plain value, as JSON text, through the core: the source vault's
 * worker reads it (`vault.content.carry`) and the destination's makes the new document from it
 * (`vault.content.accept`), within `MAX_CARRIED_ENTRIES`.
 *
 * It is refused by name, with nothing written beyond documents no block points at, when:
 * the copy came from no board of a vault that is open (`not_allowed`, so from a template, from a
 * fragment that names none or from a vault that is closed); an asset is not a document of its
 * vault (`missing`); the plugin that owns its type is off (`not_allowed`); the paste holds more
 * distinct documents than one run may vouch for, or one holds more entries than a copy may
 * (`too_large`, with the counts). Every asset is checked before any document is made.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Core
 *   participant Vault as Vault worker
 *   participant Board as Board actor
 *   Page->>Core: run board.blocks.paste (fragment with references)
 *   Core->>Core: origin board open, asset a document, plugin on
 *   Core->>Vault: vault.content.copy(asset), once per distinct asset
 *   Vault-->>Core: new asset, its type
 *   Note over Core,Vault: from another vault: carry the value out, accept it in
 *   Core->>Board: run paste with pointers and grants
 * ```
 */
import { readFragment } from "@notorious/model/fragment";
import type { CommandCall } from "@notorious/protocol";
import type { AssetView } from "@notorious/protocol/assets";
import { MAX_POINTER_GRANTS, type PointerGrant } from "@notorious/protocol/contentPointer";
import { ownField } from "@notorious/validation";
import { isNotoriousError, LimitExceededError, NotFoundError } from "@notorious/validation/errors";
import type { CreateContentParts } from "./contentCreate.ts";
import { contentPluginOf } from "./contentPointers.ts";
import { readAsset } from "./vaultAssetCalls.ts";
import { acceptContent, carryContent } from "./vaultContentCarry.ts";
import type { VaultThread } from "./vaultThread.ts";

/**
 * The command a paste runs as.
 */
const PASTE = "board.blocks.paste";

/**
 * What a paste of pointed blocks needs from the core, each part standing in for a test.
 */
export interface PasteContentParts {
  /**
   * The id of the vault the board `board` is in, or null when no open vault holds it.
   */
  vaultOf(board: string): string | null;
  /**
   * Makes a copy by value of `asset`, an asset of the vault of the board `origin`, in the vault
   * of `board`, answering the new asset and its type; refused when no open vault holds either
   * board.
   */
  copy(
    origin: string,
    board: string,
    asset: string,
    name: string,
  ): Promise<{ asset: string; type: string }>;
  /**
   * Reads one asset of the vault of `board`, or null when it holds none by that id.
   */
  read(board: string, asset: string): Promise<AssetView | null>;
  /**
   * Whether the plugin `owner` is on.
   */
  enabled(owner: string): boolean;
}

/**
 * The parts a paste uses, over the open vaults: `vaultOf` names the vault a board is in.
 */
export function pasteContentParts(
  vaultOf: (
    board: string,
  ) => { readonly id: string; readonly thread: VaultThread } | null | undefined,
  enabled: (owner: string) => boolean,
): PasteContentParts & CreateContentParts {
  return {
    create: async (board, type, version, json, entries, name) => {
      const target = vaultOf(board);
      if (target === undefined || target === null) {
        throw new NotFoundError({ message: "this board's vault is not open" });
      }
      const maker = { name, addedBy: "person", project: null };
      return await acceptContent(target.thread, { type, version, entries, json }, maker);
    },
    vaultOf: (board) => vaultOf(board)?.id ?? null,
    copy: async (origin, board, asset, name) => {
      const source = vaultOf(origin);
      const target = vaultOf(board);
      if (source === undefined || source === null || target === undefined || target === null) {
        throw new NotFoundError({ message: "this board's vault is not open" });
      }
      const maker = { name, addedBy: "person", project: null };
      if (source.id === target.id) return await target.thread.copyContent(asset, maker);
      // From another vault only the plain value travels, as text, within the carry limits.
      return await acceptContent(target.thread, await carryContent(source.thread, asset), maker);
    },
    read: async (board, asset) => {
      const found = vaultOf(board);
      return found === undefined || found === null ? null : await readAsset(found.thread, asset);
    },
    enabled,
  };
}

/**
 * The run's commands and grants once pasted content is resolved, or the refusal.
 */
export type PastedContent =
  | {
    readonly ok: true;
    readonly commands: readonly CommandCall[];
    readonly grants: readonly PointerGrant[];
  }
  | {
    readonly ok: false;
    readonly code: "not_allowed" | "missing" | "too_large" | "invalid";
    readonly message: string;
  };

/**
 * One block of a fragment that points at an asset: its id, its title for the new asset's name.
 */
interface PointedBlock {
  readonly origin: string | null;
  readonly block: string;
  readonly asset: string;
  readonly name: string;
}

/**
 * Makes a refusal.
 */
function refuse(
  code: "not_allowed" | "missing" | "too_large" | "invalid",
  message: string,
): PastedContent {
  return { ok: false, code, message };
}

/**
 * The pointed blocks of the run's paste command, with the fragment's origin board, or null when
 * the command is no paste, its fragment does not read (the board refuses it by name) or holds no
 * pointed block.
 */
function pointedBlocks(
  call: CommandCall,
): { readonly origin: string | null; readonly pointed: readonly PointedBlock[] } | null {
  if (call.command !== PASTE) return null;
  const read = readFragment(ownField(call.input, "fragment"));
  if (!read.ok) return null;
  const pointed = read.fragment.blocks.flatMap((block): PointedBlock[] =>
    block.content === undefined ? [] : [{
      origin: read.fragment.origin.board,
      block: block.id,
      asset: block.content.asset,
      name: block.title.slice(0, 100),
    }]
  );
  return pointed.length === 0 ? null : { origin: read.fragment.origin.board, pointed };
}

/**
 * Checks that the source asset is a document the vault of the board `origin` holds, whose plugin
 * is on. Answers the refusal, or null.
 */
async function sourceProblem(
  parts: PasteContentParts,
  origin: string,
  asset: string,
): Promise<PastedContent | null> {
  const view = await parts.read(origin, asset);
  if (view === null || view.kind !== "document" || view.trashed) {
    return refuse("missing", "a table in this copy is not in this vault any more");
  }
  if (contentPluginOf(view.type, parts.enabled) === null) {
    return refuse("not_allowed", "no plugin here that is on makes the content of this copy");
  }
  return null;
}

/**
 * The refusal for a copy the vault would not make: its size past the limit with the counts, a
 * source it no longer holds, or any other refusal by name.
 */
function copyRefusal(thrown: unknown): PastedContent {
  // A refusal crossing from the vault worker arrives wrapped, its typed error as the cause.
  const error = thrown instanceof Error && isNotoriousError(thrown.cause) ? thrown.cause : thrown;
  if (error instanceof LimitExceededError) {
    const entries = error.context["entries"];
    const limit = error.context["limit"];
    const unit = error.context["unit"] === "characters" ? "characters" : "entries";
    return refuse(
      "too_large",
      typeof entries === "number" && typeof limit === "number"
        ? `this content holds ${entries} ${unit} and a copy holds at most ${limit}`
        : "this content is too large to copy",
    );
  }
  if (error instanceof NotFoundError) return refuse("missing", "that content is not in this vault");
  if (!isNotoriousError(error)) throw error;
  return refuse("invalid", error.message);
}

/**
 * Makes a new document for each distinct asset the run's paste commands point at, and hands each
 * paste the new assets with the grants that vouch for them. Commands that are no paste of pointed
 * blocks pass untouched, and so does a run with none, at the cost of reading each paste's fragment.
 */
export async function resolvePastedContent(
  parts: PasteContentParts,
  board: string,
  commands: readonly CommandCall[],
  grants: readonly PointerGrant[],
): Promise<PastedContent> {
  // Most runs hold no paste of pointed blocks, and pass at once.
  const found = commands.map(pointedBlocks);
  if (found.every((each) => each === null)) return { ok: true, commands, grants };
  // Every copy must come from a board of an open vault, whatever the fragment says of itself.
  const destination = parts.vaultOf(board);
  const distinct = new Map<string, PointedBlock>();
  for (const each of found) {
    if (each === null) continue;
    const origin = each.origin === null ? null : parts.vaultOf(each.origin);
    if (destination === null || origin === null) {
      return refuse(
        "not_allowed",
        "this copy came from no open vault; copy it again here, or export it and import it",
      );
    }
    for (const pointed of each.pointed) distinct.set(`${origin}/${pointed.asset}`, pointed);
  }
  if (distinct.size + grants.length > MAX_POINTER_GRANTS) {
    return refuse(
      "too_large",
      `a paste copies at most ${MAX_POINTER_GRANTS} contents and this one holds ${distinct.size}`,
    );
  }
  // Every source is checked before any document is made, so a refusal wastes none.
  for (const pointed of distinct.values()) {
    // The origin is a board of an open vault: the loop above refused any other.
    const problem = await sourceProblem(parts, pointed.origin ?? board, pointed.asset);
    if (problem !== null) return problem;
  }
  return await copyAll(parts, board, commands, found, grants);
}

/**
 * What names a copy in a run: the vault the source is in and its asset, so two vaults' assets that
 * share an id are two copies.
 */
function madeKey(parts: PasteContentParts, pointed: PointedBlock): string {
  const origin = pointed.origin === null ? null : parts.vaultOf(pointed.origin);
  return `${origin ?? ""}/${pointed.asset}`;
}

/**
 * Copies each distinct asset once, in the order the pastes name them, answering what was made or
 * the refusal of the first copy the vault would not make.
 */
async function copyEach(
  parts: PasteContentParts,
  board: string,
  found: readonly ({ readonly pointed: readonly PointedBlock[] } | null)[],
): Promise<ReadonlyMap<string, { readonly asset: string; readonly type: string }> | PastedContent> {
  const made = new Map<string, { readonly asset: string; readonly type: string }>();
  for (const each of found) {
    for (const pointed of each?.pointed ?? []) {
      const key = madeKey(parts, pointed);
      if (made.has(key)) continue;
      try {
        made.set(
          key,
          await parts.copy(
            pointed.origin ?? board,
            board,
            pointed.asset,
            pointed.name === "" ? pointed.block : pointed.name,
          ),
        );
      } catch (error) {
        return copyRefusal(error);
      }
    }
  }
  return made;
}

/**
 * Copies each distinct asset once and rewrites each paste's input with its new assets.
 */
async function copyAll(
  parts: PasteContentParts,
  board: string,
  commands: readonly CommandCall[],
  found: readonly ({ readonly pointed: readonly PointedBlock[] } | null)[],
  grants: readonly PointerGrant[],
): Promise<PastedContent> {
  const made = await copyEach(parts, board, found);
  if ("ok" in made) return made;
  const rewritten = commands.map((call, index): CommandCall => {
    const pointers = (found[index]?.pointed ?? []).flatMap((pointed) => {
      const copy = made.get(madeKey(parts, pointed));
      return copy === undefined ? [] : [{ block: pointed.block, asset: copy.asset }];
    });
    return pointers.length === 0
      ? call
      : { command: call.command, input: { ...Object(call.input), pointers } };
  });
  const vouched = [...made.values()].map((copy) => ({ asset: copy.asset, type: copy.type }));
  return { ok: true, commands: rewritten, grants: [...grants, ...vouched] };
}
