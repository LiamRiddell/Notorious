/**
 * @module
 * An agent's reach across the other boards of its scope (ADR-0404 §2, ADR-0435, #1663). An agent
 * may point a block at content that a block on another board of its scope already shows. The core
 * finds such a block in the search worker's derived pointer table, checks that board's index still
 * points that block at the asset, reads the asset's type from the registry, and vouches for it in
 * the agent's run as a grant. The collaboration server still decides every write in
 * `pointerVerdict`, so a kind takes only a type it accepts, and a refusal reads the same whether or
 * not the asset exists: an asset that is nowhere, outside the scope, trashed or of the wrong type
 * gets no grant, or a grant the kind refuses, and the same `not_allowed` words.
 *
 * Only boards of the scope are ever looked at: the table is filtered to them before anything is
 * opened, so the work an asset outside the scope costs is the same as one that does not exist.
 *
 * ```mermaid
 * flowchart TD
 *   RUN["an agent's run"] --> ASSETS["the assets it points at"]
 *   ASSETS --> TABLE["the derived pointer table, on the scope's other boards"]
 *   TABLE --> CHECK{"the board's index still points that block at it?"}
 *   CHECK -->|"yes"| TYPE{"the registry holds it, not trashed?"}
 *   CHECK -->|"no"| NONE["no grant"]
 *   TYPE -->|"yes"| GRANT["a grant with its type"]
 *   TYPE -->|"no"| NONE
 *   GRANT --> GATE["pointerVerdict on the server"]
 *   NONE --> GATE
 * ```
 */
import { CollaborationClient } from "@notorious/collaboration-server";
import { pointersOfBlock } from "@notorious/model";
import type { Transport } from "@notorious/protocol";
import { MAX_POINTER_GRANTS, type PointerGrant } from "@notorious/protocol/contentPointer";
import { namedAssets } from "./namedAssets.ts";
import { wasStored } from "./storedAssets.ts";
import { ownField } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import type { VaultThread } from "./vaultThread.ts";
import type { SearchService } from "./searchService.ts";
import { readAsset } from "./vaultAssetCalls.ts";

/**
 * The most assets one run may name. It is the most grants a message carries (MAX_POINTER_GRANTS),
 * so one grant is possible for each. A run naming more is refused whole, before it leaves, with
 * words that say so (`reachLimitRefusal`); it is never looked at for its first ones only, because
 * the server would then refuse the rest in the one sentence every refused pointer gets and the
 * agent would look for the wrong cause (#3937).
 */
export const MAX_REACHED_ASSETS = MAX_POINTER_GRANTS;

/**
 * The most blocks of other boards one run may have opened to check an index, in all. An asset the
 * core stored lately opens none, and an honest asset shown on another board opens one, so this
 * only bounds a run that names forged table entries: the work stays at most as long as a run at
 * the old limit of eight assets with four places each.
 */
export const MAX_INDEX_CHECKS = 32;

/**
 * The most blocks of the table checked for one asset, so a forged table entry or an asset shown
 * on many boards never opens more than a few of them.
 */
export const MAX_PLACES_CHECKED = 4;

/**
 * One block the derived table says points at an asset.
 */
export interface ReachPlace {
  readonly board: string;
  readonly block: string;
}

/**
 * What the reach is read from, given by the core.
 */
export interface ReachSources {
  /**
   * The blocks on the scope's boards, other than the board the run writes, that the derived
   * table says point at `asset`.
   */
  readonly places: (asset: string) => Promise<readonly ReachPlace[]>;
  /**
   * Whether `board`'s index points `block` at `asset` now.
   */
  readonly pointsAt: (place: ReachPlace, asset: string) => Promise<boolean>;
  /**
   * The asset's type, or null when the registry holds none by that id or it is trashed.
   */
  readonly typeOf: (asset: string) => Promise<string | null>;
  /**
   * Whether the core stored `asset` lately in this vault (storedAssets.ts): a picture the agent
   * stored and now places is shown by no block of its scope yet.
   */
  readonly stored: (asset: string) => boolean;
}

/**
 * The assets a run message points at, in the order it names them, each once, at most `limit`: a
 * content pointer's `asset` (`board.block.point`, an add's `block.content.asset`) and a picture's
 * or a row's file's (`<id>.<extension>`, ADR-0486). A run in a transaction never carries grants,
 * so it reaches nothing (ADR-0413). Anything not of that shape names none.
 */
function namedByRun(message: unknown, limit: number): string[] {
  if (ownField(message, "type") !== "run" || ownField(message, "transaction") !== undefined) {
    return [];
  }
  const commands = ownField(message, "commands");
  if (!Array.isArray(commands)) return [];
  // A point names its asset at the top of its input; every other command, in a field of a pointer.
  const inputs = commands.map((call) => {
    const input = ownField(call, "input");
    return ownField(call, "command") === "board.block.point"
      ? { content: { asset: ownField(input, "asset") } }
      : input;
  });
  return namedAssets(inputs, limit);
}

/**
 * The assets a run message points at, the first MAX_REACHED_ASSETS of them (see `namedByRun`).
 */
export function pointedAssets(message: unknown): string[] {
  return namedByRun(message, MAX_REACHED_ASSETS);
}

/**
 * The words an agent is told when its run names more assets than MAX_REACHED_ASSETS, or null when
 * it names no more than that. They say the limit, how many the run named and what to do, and
 * nothing else: the count is read from the agent's own message, so it says nothing about any
 * asset, whether it exists or whether its board is in reach.
 */
export function reachLimitRefusal(message: unknown): string | null {
  // Reads one past the limit first, so an ordinary run costs no more than it did.
  if (namedByRun(message, MAX_REACHED_ASSETS + 1).length <= MAX_REACHED_ASSETS) return null;
  const named = namedByRun(message, Number.MAX_SAFE_INTEGER).length;
  return `this call names ${named} different pictures or files and one call takes at most ` +
    `${MAX_REACHED_ASSETS}; nothing was changed. Place them in more than one call, ` +
    `at most ${MAX_REACHED_ASSETS} different pictures or files in each (the same one named ` +
    `again counts once)`;
}

/**
 * The grants the core vouches for an agent's run: one for each asset it points at that a block
 * on another board of its scope shows now. A source that fails gives no grant for that asset,
 * which the server refuses as it would any other, so a failing board or registry never widens
 * the reach.
 */
export async function reachGrants(
  message: unknown,
  sources: ReachSources,
): Promise<PointerGrant[]> {
  const grants: PointerGrant[] = [];
  const spent = { checks: 0 };
  for (const asset of pointedAssets(message)) {
    const type = await reachedType(asset, sources, spent).catch((error: unknown) =>
      loggedFallback(error, null, "core")
    );
    if (type !== null) grants.push({ asset, type });
  }
  return grants;
}

/**
 * The type of `asset` when a block on another board of the scope shows it now, or null.
 */
async function reachedType(
  asset: string,
  sources: ReachSources,
  spent: { checks: number },
): Promise<string | null> {
  return sources.stored(asset) || (await reached(asset, sources, spent))
    ? await sources.typeOf(asset)
    : null;
}

/**
 * Whether a block the table names for `asset` still points at it, checking at most
 * MAX_PLACES_CHECKED of them, and no more once the run has spent MAX_INDEX_CHECKS in all.
 */
async function reached(
  asset: string,
  sources: ReachSources,
  spent: { checks: number },
): Promise<boolean> {
  const places = (await sources.places(asset)).slice(0, MAX_PLACES_CHECKED);
  for (const place of places) {
    if (spent.checks >= MAX_INDEX_CHECKS) return false;
    spent.checks += 1;
    if (await sources.pointsAt(place, asset)) return true;
  }
  return false;
}

/**
 * `message` with `grants` set to what the core vouches, or as it is when it vouches none. The
 * message has already lost whatever grants the agent sent (`withoutGrants`).
 */
export function withReach(message: unknown, grants: readonly PointerGrant[]): unknown {
  if (grants.length === 0 || typeof message !== "object" || message === null) return message;
  return { ...message, grants: grants.map((grant) => ({ ...grant })) };
}

/**
 * What checking a board's index takes from the core: a connection to the board, opened and held
 * loaded, and the person's name and own sessions, so the short check is never drawn as someone
 * else on that board.
 */
export interface IndexHost {
  /**
   * Holds the board loaded until the answered function is called.
   */
  readonly use: (board: string) => () => void;
  readonly open: (board: string) => Promise<void>;
  readonly connect: (board: string) => Transport;
  readonly person: () => string;
  readonly own: (session: string) => void;
}

/**
 * What one agent connection's reach is read from.
 */
export interface ReachOptions {
  /**
   * The board the connection writes, which the server's own check covers.
   */
  readonly board: string;
  /**
   * The boards the agent's scope names now, read at each run, so a widened scope counts.
   */
  readonly scope: () => "all" | readonly string[];
  /**
   * The boards of the agent's vault.
   */
  readonly boards: () => readonly string[];
  readonly placesOf: (
    asset: string,
    boards: ReadonlySet<string>,
  ) => Promise<readonly ReachPlace[]>;
  readonly asset: (
    asset: string,
  ) => Promise<{ readonly type: string; readonly trashed: boolean } | null>;
  readonly stored: (asset: string) => boolean;
  readonly host: IndexHost;
}

/**
 * The sources of one agent connection's reach: the table on the other boards of its vault that
 * its scope names, each checked against its board's index, and the registry's type of a live
 * asset.
 */
export function reachSources(options: ReachOptions): ReachSources {
  return {
    places: (asset) => {
      const named = options.scope();
      const boards = options.boards().filter((id) =>
        id !== options.board && (named === "all" || named.includes(id))
      );
      if (boards.length === 0) return Promise.resolve([]);
      return options.placesOf(asset, new Set(boards));
    },
    pointsAt: (place, asset) => indexPointsAt(options.host, place, asset),
    stored: options.stored,
    typeOf: async (asset) => {
      const found = await options.asset(asset);
      return found === null || found.trashed ? null : found.type;
    },
  };
}

/**
 * Whether the board's index points the block at `asset` now: the core reads the board as the
 * person, through the server, so the table is never trusted on its own (ADR-0435 §5).
 */
export async function indexPointsAt(
  host: IndexHost,
  place: ReachPlace,
  asset: string,
): Promise<boolean> {
  const release = host.use(place.board);
  let client: CollaborationClient;
  try {
    await host.open(place.board);
    client = new CollaborationClient(host.connect(place.board));
  } catch (error) {
    release();
    throw error;
  }
  try {
    await client.hello({ kind: "person", name: host.person() });
    const session = client.peer?.session;
    if (session !== undefined) host.own(session);
    const index = await client.subscribe(place.board);
    // Every place a block holds a pointer: a heavy kind's content, a picture, a row's file.
    return pointersOfBlock(index.block(place.block)).includes(asset);
  } finally {
    client.release(place.board);
    client.close();
    release();
  }
}

/**
 * The boards an agent's scope names, read at each run: every board of its vault, or a list.
 */
export type AgentScope = () => "all" | readonly string[];

/**
 * What one agent connection reaches through, as the core holds it: the board it writes, its
 * scope, its vault, the search worker and the way the index is read.
 */
export interface AgentReach {
  readonly board: string;
  /**
   * The boards the agent's scope names now; none but its own board when not given.
   */
  readonly scope: AgentScope | undefined;
  readonly vault: {
    readonly boardList: () => readonly { readonly id: string }[];
    readonly thread: Pick<VaultThread, "assetRequest">;
  };
  readonly search: Pick<SearchService, "placesOf">;
  readonly host: IndexHost;
}

/**
 * The sources of an agent connection's reach over the core's own parts.
 */
export function agentReachSources(reach: AgentReach): ReachSources {
  return reachSources({
    board: reach.board,
    scope: reach.scope ?? (() => [reach.board]),
    host: reach.host,
    boards: () => reach.vault.boardList().map((listed) => listed.id),
    placesOf: (asset, boards) => reach.search.placesOf(asset, boards),
    asset: (asset) => readAsset(reach.vault.thread, asset),
    stored: (asset) => wasStored(reach.vault.thread, asset),
  });
}

/**
 * A send that keeps an agent's messages in order while the core looks up the reach of a run that
 * points: such a run waits for its grants, and every message after it waits behind it. A run
 * that points at nothing, with nothing waiting, goes straight on.
 */
export function reachingSender(
  send: (message: unknown) => void,
  sources: ReachSources,
): (message: unknown) => void {
  let waiting = 0;
  let last: Promise<void> = Promise.resolve();
  return (message: unknown) => {
    if (waiting === 0 && pointedAssets(message).length === 0) {
      send(message);
      return;
    }
    waiting++;
    last = last
      .then(async () => send(withReach(message, await reachGrants(message, sources))))
      .catch((error: unknown) => loggedFallback(error, undefined, "core"))
      .finally(() => waiting--);
  };
}

/**
 * The send of an agent's connection: its messages go on to `transport` in order, each run that
 * points carrying what the core vouches it reaches. The message has already lost whatever grants
 * the agent sent (`withoutGrants`).
 */
export function agentForward(transport: Transport, reach: AgentReach): (message: unknown) => void {
  return reachingSender((message) => transport.send(message), agentReachSources(reach));
}
