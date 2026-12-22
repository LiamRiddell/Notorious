/**
 * @module
 * The names Notorious keeps a secret under in the operating system's credential store (#1439,
 * ADR-0207 addendum): a model's key, a storage backend's credentials and a vault's sync key
 * (#1424). A name is `Notorious/<kind>/<id>`: the app's own prefix, the kind of secret
 * and the id of what it belongs to, and nothing else, so no name holds a person's words, a path
 * or the secret itself, and no two kinds can collide. Each kind says what its ids look like, and a
 * name is made only from an id of that shape: a prototype-shaped id, a look-alike character, a
 * separator or an oversized id makes no name, and nothing reaches the store.
 *
 * Both sides of the store read the same rules: the core makes the name, and the credential
 * worker refuses any name that is not one of these before Windows is asked.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: kind and id"] -->|secretTarget| NAME["Notorious/model/01JB..."]
 *   NAME -->|"secret.put, secret.get, secret.remove"| HOST["Shell host"]
 *   HOST --> WORKER["Credential worker: SECRET_TARGET checked again"]
 *   WORKER --> STORE[("Windows Credential Manager")]
 * ```
 */
import { text } from "@notorious/validation";

/**
 * The prefix of every name Notorious keeps a secret under.
 */
export const SECRET_TARGET_PREFIX = "Notorious";

/**
 * The longest secret kept, in UTF-16 code units: Windows keeps at most 2,560 bytes of a generic
 * credential (`CRED_MAX_CREDENTIAL_BLOB_SIZE`), and a secret is kept as UTF-16, two bytes a unit.
 */
export const MAX_SECRET_LENGTH = 1_280;

/**
 * The kinds of secret and the shape of the ids each belongs to. A model's id is the ULID the core
 * makes for it; a storage backend's credentials are kept under the ULID the core makes for the
 * backend, and a vault's sync key under the vault's own id, a ULID too (#1424). A new kind of
 * secret is a row here.
 */
export const SECRET_KINDS = Object.freeze(
  {
    model: /^[0-9A-HJKMNP-TV-Z]{26}$/,
    // A provider's one credential, under the provider's id (ADR-0539).
    provider: /^[0-9A-HJKMNP-TV-Z]{26}$/,
    storage: /^[0-9A-HJKMNP-TV-Z]{26}$/,
    vault: /^[0-9A-HJKMNP-TV-Z]{26}$/,
    // This device's own key for a vault, beside the vault's key (ADR-0404 section 4).
    device: /^[0-9A-HJKMNP-TV-Z]{26}$/,
  } as const,
);

/**
 * One kind of secret.
 */
export type SecretKind = keyof typeof SECRET_KINDS;

/**
 * Every name a secret may be kept under: the prefix, a kind in lower case letters and an id of
 * plain ASCII letters and digits. The worker reads each request's name through it.
 */
export const SECRET_TARGET = text({
  min: SECRET_TARGET_PREFIX.length + 4,
  max: SECRET_TARGET_PREFIX.length + 2 + 16 + 64,
  pattern: new RegExp(`^${SECRET_TARGET_PREFIX}/[a-z]{1,16}/[0-9A-Za-z]{1,64}$`),
  description: "The name a secret is kept under",
});

/**
 * A secret as kept: 1 to MAX_SECRET_LENGTH well-formed characters. Its refusals never repeat it.
 */
export const SECRET_TEXT = text({ min: 1, max: MAX_SECRET_LENGTH, description: "A secret" });

/**
 * The name the secret of `kind` for `id` is kept under, or null when `id` is not an id of that
 * kind, so a hostile id makes no name at all.
 */
export function secretTarget(kind: SecretKind, id: string): string | null {
  const shape = Object.hasOwn(SECRET_KINDS, kind) ? SECRET_KINDS[kind] : null;
  if (shape === null || typeof id !== "string" || !shape.test(id)) return null;
  return `${SECRET_TARGET_PREFIX}/${kind}/${id}`;
}
