/**
 * @module
 * Making and checking agent keys (#1558, ADR-0361). A key is `notorious_<id>_<secret>`: the id
 * names the agent, the secret is 32 random bytes as hex. The core keeps a random salt and the
 * SHA-256 of the salt followed by the secret, never the secret, and checks a key by hashing what
 * it is given the same way and comparing the two hashes byte by byte in constant time. A key
 * whose agent is unknown is hashed and compared all the same, against a stand-in, so how long a
 * refusal takes does not say whether the id is known.
 *
 * The secret is random and as long as the hash, so one round of SHA-256 is enough: there is no
 * password to guess, only 2^256 secrets.
 *
 * ```mermaid
 * flowchart LR
 *   MINT["mintKey: id, secret, salt"] --> HASH["hashSecret: SHA-256(salt, secret)"]
 *   HASH --> KEPT[("kept: id, salt, hash")]
 *   GIVEN["Bearer key"] --> READ["readKey: the shape, else malformed"]
 *   READ --> AGAIN["hashSecret with the kept salt"]
 *   AGAIN --> SAME{"sameBytes, constant time"}
 *   KEPT --> SAME
 * ```
 */
import { bytesToHex, randomHex, sameBytes } from "@notorious/common";
import { AGENT_KEY_LENGTH, AGENT_KEY_PATTERN, AGENT_KEY_PREFIX } from "@notorious/protocol";

/**
 * How many random bytes a key's secret holds.
 */
export const SECRET_BYTES = 32;

/**
 * How many random bytes a salt holds.
 */
export const SALT_BYTES = 16;

/**
 * How many random bytes an agent's id holds.
 */
export const ID_BYTES = 8;

/**
 * A key as it is kept: the salt and the hash of the secret, both as hex.
 */
export interface KeptHash {
  readonly salt: string;
  readonly hash: string;
}

/**
 * A key read back into its parts.
 */
export interface KeyParts {
  readonly agent: string;
  readonly secret: string;
}

/**
 * A new agent's id: 16 hex digits.
 */
export function newAgentId(): string {
  return randomHex(ID_BYTES);
}

/**
 * The SHA-256 of `salt` followed by `secret`, as hex.
 */
export async function hashSecret(salt: string, secret: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${salt}:${secret}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return bytesToHex(digest);
}

/**
 * A new key for the agent `agent`, with what is kept of it.
 */
export async function mintKey(agent: string): Promise<{ readonly key: string; kept: KeptHash }> {
  const secret = randomHex(SECRET_BYTES);
  const salt = randomHex(SALT_BYTES);
  return {
    key: `${AGENT_KEY_PREFIX}${agent}_${secret}`,
    kept: { salt, hash: await hashSecret(salt, secret) },
  };
}

/**
 * A key's parts, or null for anything not shaped as a key: of the wrong length, with another
 * prefix, with letters that are not lower-case hex, or not text at all. The length is checked
 * first, so a long value is refused without reading it.
 */
export function readKey(value: unknown): KeyParts | null {
  if (typeof value !== "string" || value.length !== AGENT_KEY_LENGTH) return null;
  if (!AGENT_KEY_PATTERN.test(value)) return null;
  const rest = value.slice(AGENT_KEY_PREFIX.length);
  return { agent: rest.slice(0, 16), secret: rest.slice(17) };
}

/**
 * A salt and hash nothing matches, compared against when the agent is unknown so a refusal
 * takes as long as a check.
 */
const STAND_IN: KeptHash = Object.freeze({ salt: "0".repeat(32), hash: "0".repeat(64) });

/**
 * Whether `secret` is the one `kept` was made from, compared in constant time. With no kept
 * hash (an unknown agent, or one with no key yet) the stand-in is compared and false answered.
 */
export async function secretMatches(secret: string, kept: KeptHash | null): Promise<boolean> {
  const against = kept ?? STAND_IN;
  const given = await hashSecret(against.salt, secret);
  const encoder = new TextEncoder();
  const same = sameBytes(encoder.encode(given), encoder.encode(against.hash));
  return kept !== null && same;
}
