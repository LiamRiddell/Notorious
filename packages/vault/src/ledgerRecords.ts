/**
 * @module
 * The signed, write-once records of a vault's devices and decisions (ADR-0404 §4, ADR-0408):
 *
 * ```
 * devices/<replica>/NNNNNN.dev      a device's own record: its key, its peers' tag, its role, its
 *                                   name and the plugin data versions it runs
 * decisions/<replica>/NNNNNN.dec    a decision the device signs: admit, revoke, erase, a plugin's
 *                                   floor, or its acknowledgment of a floor
 * ```
 *
 * A record file is one line of JSON, `{ "format": 1, "body": "<JSON text>", "signature": "<base
 * 64>" }`. The signature is the writer's device key over a fixed prefix naming the record's kind of
 * file, then the body's exact text, so nothing is signed after being parsed and written again. Each
 * body names the vault, its writer's replica, its own number (the file's) and the SHA-256 of the
 * writer's record before it, so a record copied into another vault, another folder or another
 * place in the chain does not read as one. This file reads and builds single records; `ledger.ts`
 * reads the whole ledger.
 */
import { FormatError } from "@notorious/validation/errors";
import {
  check,
  checkJson,
  dictionary,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  text,
  variant,
} from "@notorious/validation";
import { decodeBase64, encodeBase64 } from "@std/encoding";
import { type DeviceKey, SIGNATURE_BYTES, signWith, verifyWith } from "./deviceKeys.ts";
import { ID_PATTERN } from "./ids.ts";

/**
 * The record format this build reads and writes.
 */
export const RECORD_FORMAT = 1;

/**
 * The largest record file: a revocation naming every document a device wrote is the largest.
 */
export const MAX_RECORD_BYTES = 1024 * 1024;

/**
 * The largest record number in one device's folder.
 */
export const MAX_RECORD_NUMBER = 999_999;

/**
 * The roles a device holds in a vault. An owner admits and revokes devices and erases files; a
 * member writes content.
 */
export const DEVICE_ROLES = ["owner", "member"] as const;

/**
 * A device's role.
 */
export type DeviceRole = (typeof DEVICE_ROLES)[number];

/**
 * The two folders of signed records.
 */
export type RecordFolder = "devices" | "decisions";

/**
 * The extension of each folder's files.
 */
const EXTENSION: Readonly<Record<RecordFolder, string>> = { devices: "dev", decisions: "dec" };

const ID = text({ max: 26, pattern: ID_PATTERN });
const HASH = text({ max: 64, pattern: /^[0-9a-f]{64}$/ });
const KEY = text({ max: 44, pattern: /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/ });
const NUMBER = number({ min: 1, max: MAX_RECORD_NUMBER, whole: true });
const CHUNK_NUMBER = number({ min: 0, max: 0xffff_ffff, whole: true });
const VERSION = number({ min: 1, max: 1_000_000, whole: true });
const PLUGIN = text({ max: 40, pattern: /^[a-z][A-Za-z]{0,39}$/ });
const FOLDER = text({ max: 31, pattern: /^(tree|threads|docs\/[0-9A-HJKMNP-TV-Z]{26})$/ });
const FRONTIER = text({ max: 40, pattern: /^(0|[1-9][0-9]{0,9})@(0|[1-9][0-9]{0,19})$/ });

/**
 * The chunks a device had written, per document folder, that a decision names.
 */
const LAST_CHUNKS = dictionary(CHUNK_NUMBER, {
  max: 100_000,
  names: /^(tree|threads|docs\/[0-9A-HJKMNP-TV-Z]{26})$/,
});

/**
 * The fields every record body starts with.
 */
const HEAD = {
  vault: ID,
  replica: ID,
  number: NUMBER,
  follows: nullable(HASH),
} as const;

/**
 * A device's own record, signed with its own key.
 */
const DEVICE_RECORD = object({
  kind: literal("device"),
  ...HEAD,
  key: KEY,
  peers: text({ max: 10, pattern: /^[0-9a-f]{10}$/ }),
  role: oneOf(DEVICE_ROLES),
  name: text({ max: 100 }),
  plugins: dictionary(VERSION, { max: 200, names: /^[a-z][A-Za-z]{0,39}$/ }),
});

/**
 * An owner's admission of a device, naming its key and role.
 */
const ADMIT = object({
  kind: literal("admit"),
  ...HEAD,
  device: ID,
  key: KEY,
  role: oneOf(DEVICE_ROLES),
});

/**
 * An owner's revocation of a device: its chunks after `lastChunks` and its decisions after
 * `lastDecision` are no longer accepted.
 */
const REVOKE = object({
  kind: literal("revoke"),
  ...HEAD,
  device: ID,
  lastChunks: LAST_CHUNKS,
  lastDecision: number({ min: 0, max: MAX_RECORD_NUMBER, whole: true }),
});

/**
 * An owner's erase of an asset, naming the blobs it removes and the versions it covers (#1683
 * acts on it; this build reads and checks it).
 */
const ERASE = object({
  kind: literal("erase"),
  ...HEAD,
  asset: ID,
  blobs: list(HASH, { max: 1_000 }),
  covers: dictionary(list(FRONTIER, { max: 1_000 }), {
    max: 1_000,
    names: /^(assets|docs\/[0-9A-HJKMNP-TV-Z]{26})$/,
  }),
});

/**
 * A plugin's floor (ADR-0408 §1): the version below which no device writes its data.
 */
const FLOOR = object({
  kind: literal("floor"),
  ...HEAD,
  plugin: PLUGIN,
  version: VERSION,
  document: FOLDER,
  at: list(FRONTIER, { max: 1_000 }),
});

/**
 * A device's acknowledgment of a floor, naming its last chunks pushed before it (ADR-0408 §4).
 */
const ACKNOWLEDGE = object({
  kind: literal("acknowledge"),
  ...HEAD,
  plugin: PLUGIN,
  version: VERSION,
  lastChunks: LAST_CHUNKS,
});

/**
 * Any decision.
 */
const DECISION = variant("kind", [ADMIT, REVOKE, ERASE, FLOOR, ACKNOWLEDGE]);

/**
 * A device's own record.
 */
export type DeviceRecord = Infer<typeof DEVICE_RECORD>;

/**
 * A decision as a device signed it.
 */
export type Decision = Infer<typeof DECISION>;

/**
 * A decision's body before its head is filled in.
 */
export type DecisionFields = DistributiveOmit<Decision, keyof typeof HEAD>;

/**
 * A device record's body before its head is filled in.
 */
export type DeviceFields = Omit<DeviceRecord, keyof typeof HEAD>;

/**
 * `Omit` over each member of a union.
 */
type DistributiveOmit<Type, Key extends PropertyKey> = Type extends unknown ? Omit<Type, Key>
  : never;

/**
 * The envelope of a record file.
 */
const ENVELOPE = object({
  format: number({ min: 1, max: 1_000, whole: true }),
  body: text({ max: MAX_RECORD_BYTES }),
  signature: text({ max: 88, pattern: /^[A-Za-z0-9+/]{86}==$/ }),
});

/**
 * Why a record was not read.
 */
export type RecordProblem =
  | "bad_record"
  | "newer_format"
  | "wrong_place"
  | "bad_signature"
  | "unknown_signer"
  | "revoked_signer"
  | "not_allowed"
  | "tag_taken"
  | "forged_floor";

/**
 * A record that was not read, with the reason.
 */
export class RecordError extends FormatError {
  readonly problem: RecordProblem;

  constructor(problem: RecordProblem, message: string) {
    super({ code: "vault.record-refused", message, context: { problem } });
    this.name = "RecordError";
    this.problem = problem;
  }
}

/**
 * A record file read and its body checked, before its signature is: the body's text, which is what
 * was signed, and the signature.
 */
export interface ReadRecord<Body> {
  readonly path: string;
  readonly body: Body;
  readonly signed: Uint8Array;
  readonly signature: Uint8Array;
}

/**
 * A record file's name for its number.
 */
export function recordName(folder: RecordFolder, number: number): string {
  return `${String(number).padStart(6, "0")}.${EXTENSION[folder]}`;
}

/**
 * The number in a record file's name, or undefined when the name is not one of `folder`'s.
 */
export function readRecordName(folder: RecordFolder, name: string): number | undefined {
  const match = new RegExp(`^(\\d{6})\\.${EXTENSION[folder]}$`).exec(name);
  if (match === null) return undefined;
  const number = Number(match[1]);
  return number >= 1 ? number : undefined;
}

/**
 * What a record's signature covers: a prefix naming its folder, then its body's text.
 */
function signedBytes(folder: RecordFolder, body: string): Uint8Array {
  return new TextEncoder().encode(`notorious.${folder}.${RECORD_FORMAT}\n${body}`);
}

/**
 * Builds a record file: the body as text, signed with `key`.
 */
export async function encodeLedgerRecord(
  folder: RecordFolder,
  body: DeviceRecord | Decision,
  key: DeviceKey,
): Promise<Uint8Array> {
  const bodyText = JSON.stringify(body);
  const signature = await signWith(key, signedBytes(folder, bodyText));
  const file = { format: RECORD_FORMAT, body: bodyText, signature: encodeBase64(signature) };
  return new TextEncoder().encode(JSON.stringify(file) + "\n");
}

/**
 * Reads a record file found at `<folder>/<replica>/<number>`, checking that its body names this
 * vault, that folder's replica and that number. Its signature is checked by the ledger, which
 * knows the key it must be under.
 */
export function decodeLedgerRecord(
  folder: RecordFolder,
  bytes: Uint8Array,
  place: {
    readonly path: string;
    readonly vault: string;
    readonly replica: string;
    readonly number: number;
  },
): ReadRecord<DeviceRecord | Decision> {
  // The envelope, then the body by its folder's schema, then the place the body says it belongs.
  if (bytes.byteLength > MAX_RECORD_BYTES) throw new RecordError("bad_record", "too large");
  let textRead: string;
  try {
    textRead = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new RecordError("bad_record", "not UTF-8 text");
  }
  const envelope = checkJson(ENVELOPE, textRead, place.path);
  if (!envelope.ok) throw new RecordError("bad_record", envelope.problem.message);
  if (envelope.value.format > RECORD_FORMAT) {
    throw new RecordError("newer_format", `record format ${envelope.value.format} is newer`);
  }
  const shape = folder === "devices" ? DEVICE_RECORD : DECISION;
  const body = checkJson(shape, envelope.value.body, place.path);
  if (!body.ok) throw new RecordError("bad_record", body.problem.message);
  const value = body.value;
  if (
    value.vault !== place.vault || value.replica !== place.replica || value.number !== place.number
  ) {
    throw new RecordError("wrong_place", "the record names another vault, device or number");
  }
  const signature = decodeBase64(envelope.value.signature);
  if (signature.byteLength !== SIGNATURE_BYTES) {
    throw new RecordError("bad_record", "the signature is not 64 bytes");
  }
  return {
    path: place.path,
    body: value,
    signed: signedBytes(folder, envelope.value.body),
    signature,
  };
}

/**
 * True when a read record is signed by `publicKey`.
 */
export async function recordSignedBy(
  record: ReadRecord<unknown>,
  publicKey: Uint8Array,
): Promise<boolean> {
  return await verifyWith(publicKey, record.signed, record.signature);
}

/**
 * True when `value` is a decision body; used by tests that build hostile records.
 */
export function isDecision(value: unknown): value is Decision {
  return check(DECISION, value).ok;
}
