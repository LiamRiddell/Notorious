/**
 * @module
 * Which device wrote a change, read from the change itself (ADR-0404 §4). Loro names every change
 * by its writer's 64-bit peer id, chosen by the writer, so nothing in a change ties it to a device:
 * a replica that reuses another device's peer id and counters splits the vault's replicas for good
 * (the security review's `sec_loro.ts` D). Vault format 3 ties the two by construction. A device's
 * peer ids all start with a 40-bit tag derived from its replica id, and end with 24 bits chosen at
 * random for each document a process writes:
 *
 * ```
 * peer = tag(replica) << 24 | session
 * ```
 *
 * A chunk in `changes/<replica>/` may hold only changes whose peer carries that replica's tag, so a
 * reused or foreign peer is refused on every device the moment its chunk is read, whatever order
 * the chunks arrive in. The vault's ledger refuses to admit a device whose tag another admitted
 * device already has.
 *
 * ```mermaid
 * flowchart LR
 *   REPLICA["replica id<br/>01JB8Q..."] -->|"FNV-1a 64, top 40 bits"| TAG["tag"]
 *   TAG --> PEER["peer = tag, session"]
 *   SESSION["24 random bits<br/>per document per process"] --> PEER
 *   PEER -->|"read back from a chunk"| CHECK{"tag of the folder's replica?"}
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";

/**
 * How many bits of a peer id name the device that wrote with it.
 */
export const WRITER_TAG_BITS = 40n;

/**
 * How many bits of a peer id are chosen afresh for each document a process writes.
 */
export const WRITER_SESSION_BITS = 24n;

/**
 * A replica id: 26 characters of Crockford base 32, as the vault's ids are.
 */
const REPLICA = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * A peer id as Loro writes it: a 64-bit number in decimal.
 */
const PEER = /^(0|[1-9][0-9]{0,19})$/;

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const SIXTY_FOUR_BITS = (1n << 64n) - 1n;
const SESSION_MASK = (1n << WRITER_SESSION_BITS) - 1n;

/**
 * The 40-bit tag every peer id of `replica` starts with. It is never zero, so a peer id written
 * before vault format 3 (a random 64-bit number) almost never passes for a device's.
 */
export function writerTag(replica: string): bigint {
  if (typeof replica !== "string" || !REPLICA.test(replica)) {
    throw new ArgumentError({
      code: "vault.bad-id",
      message: "a writer is a 26-character replica id",
      context: { argument: "replica" },
    });
  }
  let hash = FNV_OFFSET;
  for (const character of replica) {
    hash = ((hash ^ BigInt(character.charCodeAt(0))) * FNV_PRIME) & SIXTY_FOUR_BITS;
  }
  const tag = hash >> (64n - WRITER_TAG_BITS);
  return tag === 0n ? 1n : tag;
}

/**
 * A fresh peer id for `replica`: its tag, then 24 random bits. Loro reserves the largest 64-bit
 * value, which a session of all ones under the largest tag would give, so that session is skipped.
 */
export function writerPeer(replica: string, random: () => number = randomSession): bigint {
  const tag = writerTag(replica);
  let session = BigInt(random()) & SESSION_MASK;
  if (session === SESSION_MASK) session -= 1n;
  return (tag << WRITER_SESSION_BITS) | session;
}

/**
 * The tag a peer id carries, or null when the text is not a peer id.
 */
export function peerTag(peer: string): bigint | null {
  if (typeof peer !== "string" || !PEER.test(peer)) return null;
  const value = BigInt(peer);
  if (value > SIXTY_FOUR_BITS) return null;
  return value >> WRITER_SESSION_BITS;
}

/**
 * True when `peer` is one of `replica`'s peer ids.
 */
export function isPeerOf(peer: string, replica: string): boolean {
  const tag = peerTag(peer);
  return tag !== null && tag === writerTag(replica);
}

/**
 * The tag as the ledger writes it: ten lower-case hex digits.
 */
export function writerTagText(replica: string): string {
  return writerTag(replica).toString(16).padStart(10, "0");
}

/**
 * 24 random bits.
 */
function randomSession(): number {
  const bytes = crypto.getRandomValues(new Uint8Array(3));
  return ((bytes[0] ?? 0) << 16) | ((bytes[1] ?? 0) << 8) | (bytes[2] ?? 0);
}
