/**
 * @module
 * The core's side of the pointer check (ADR-0404 §2, #1663). The collaboration server checks every
 * write of a block's `content: { asset }` (`pointerGate.ts` in `@notorious/collaboration-server`);
 * the core is the one writer that may vouch for an asset in a run, by handing its grants with the
 * run: an asset it created in the same run (a dataset made for a new table), or one it checked the
 * person can read. That is the primitive "create and point in one run":
 *
 * ```ts
 * const asset = ...; // the content document the core just made, and its type
 * await core.run(board, [{ command: "board.block.point", input: { id, asset } }], note, null,
 *   false, [{ asset, type: part.type }]);
 * ```
 *
 * The server reads grants only from the person's own session, which only the core holds, and the
 * core strips any `grants` from what an agent sends (`withoutGrants`), so neither an agent nor the
 * page can vouch for an asset.
 */
import { ownField } from "@notorious/validation";

/**
 * The fields only the core's own connections may carry: the assets it vouches for, the group link
 * of a command that writes several documents (ADR-0404 §5), which would otherwise let a writer
 * tie its change to another document's history, and the hello's `grouped` (ADR-0505), which is
 * what makes the board take that link from a connection that writes as an agent.
 */
const CORE_ONLY = ["grants", "link", "grouped", "holder"] as const;

/**
 * `message` as an agent may send it on: with no `grants`, no `link` and no `grouped`, anything
 * else as it is.
 */
export function withoutGrants(message: unknown): unknown {
  if (typeof message !== "object" || message === null || Array.isArray(message)) return message;
  if (CORE_ONLY.every((key) => ownField(message, key) === undefined)) return message;
  return Object.fromEntries(
    Object.entries(message).filter(([key]) => !CORE_ONLY.some((own) => own === key)),
  );
}
