/**
 * @module
 * Reads untrusted collaboration messages (collaboration.ts). Every message a client sends is
 * read here before the server acts on it, through its schema in collaborationMessages.ts: a
 * plain object with exactly the fields its type allows, every id, number and text checked, and
 * every list bounded. Anything else is refused with a code and a message a person can read,
 * never a crash.
 */
import {
  check,
  fieldsOf,
  number,
  read,
  type Schema,
  text,
  unknownValue,
  type ValidationProblem,
} from "@notorious/validation";
import {
  type BoardOperation,
  type ClientMessage,
  COLLABORATION_PROTOCOL_VERSION,
  ITEM_ID_PATTERN,
  type LockDetails,
  MAX_REFUSAL_MESSAGE,
  REFUSAL_CODES,
  type RefusalCode,
  type RefusedMessage,
  SESSION_ID_PATTERN,
} from "./collaboration.ts";
import {
  BOARD_OPERATION,
  BREAK_MESSAGE,
  COMMAND_MESSAGE,
  EDIT_GROUP,
  EDIT_MESSAGE,
  HELLO_MESSAGE,
  HISTORY_MESSAGE,
  LOCK_MESSAGE,
  PRESENCE_MESSAGE,
  READ_MESSAGE,
  RENEW_MESSAGE,
  RUN_MESSAGE,
  SELECT_MESSAGE,
  SUBSCRIBE_MESSAGE,
  TRANSACTION_MESSAGE,
  UNLOCK_MESSAGE,
  UNSUBSCRIBE_MESSAGE,
} from "./collaborationMessages.ts";
import { isShownChat } from "./cursorChat.ts";
import { isHiddenCharacter } from "./hiddenCharacters.ts";

export {
  BRING,
  type Bring,
  FOLLOWS,
  MAX_BROUGHT,
  MAX_COORDINATE,
  MAX_SIZE,
  MAX_SUMMONS,
  MAX_TIMER_MS,
  MAX_TITLE,
  MAX_VIEW_SIZE,
  MIN_VIEW_SIZE,
  type PresenceTimer,
  START_VIEW,
  SUMMON_COUNT,
  TIMER,
  WRITER_VIEW,
  type WriterView,
} from "./collaborationMessages.ts";

/**
 * The outcome of reading a client message: the typed value, or why it was refused.
 */
export type CollaborationParse<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: RefusalCode; readonly message: string };

/**
 * The schema for each message type. A `Map`, not a plain object, so a type such as
 * `__proto__` or `constructor` finds no schema.
 */
const MESSAGES: ReadonlyMap<string, Schema<ClientMessage>> = new Map<
  string,
  Schema<ClientMessage>
>([
  ["hello", HELLO_MESSAGE],
  ["subscribe", SUBSCRIBE_MESSAGE],
  ["unsubscribe", UNSUBSCRIBE_MESSAGE],
  ["command", COMMAND_MESSAGE],
  ["run", RUN_MESSAGE],
  ["history", HISTORY_MESSAGE],
  ["lock", LOCK_MESSAGE],
  ["unlock", UNLOCK_MESSAGE],
  ["break", BREAK_MESSAGE],
  ["edit", EDIT_MESSAGE],
  ["read", READ_MESSAGE],
  ["renew", RENEW_MESSAGE],
  ["presence", PRESENCE_MESSAGE],
  ["select", SELECT_MESSAGE],
  ["transaction", TRANSACTION_MESSAGE],
]);

/**
 * A message's `type`, read without reading anything else in it.
 */
const TYPE_FIELD = fieldsOf({ type: text({ max: 100_000 }) });

/**
 * A message's `id`, read without reading anything else in it.
 */
const ID_FIELD = fieldsOf({
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * A hello's `protocol`, read first so a client speaking another version is told so by name.
 */
const PROTOCOL_FIELD = fieldsOf({ protocol: unknownValue() });

/**
 * A refusal with the code a problem calls for: `too_large` for a size limit, `invalid` for
 * anything else.
 */
function refused(problem: ValidationProblem): CollaborationParse<never> {
  return {
    ok: false,
    code: problem.tooLarge === true ? "too_large" : "invalid",
    message: `${problem.path}: ${problem.message}`.slice(0, MAX_REFUSAL_MESSAGE),
  };
}

/**
 * A refusal of `code` with `message`.
 */
function refuse(code: RefusalCode, message: string): CollaborationParse<never> {
  return { ok: false, code, message: message.slice(0, MAX_REFUSAL_MESSAGE) };
}

/**
 * Reads a hello. A client speaking another protocol version is refused as such before the
 * rest is read, and the writer's name is trimmed and must still say something visible.
 */
function readHello(value: unknown): CollaborationParse<ClientMessage> {
  const protocol = check(PROTOCOL_FIELD, value);
  if (protocol.ok && protocol.value.protocol !== COLLABORATION_PROTOCOL_VERSION) {
    return refuse("version", `this server speaks protocol ${COLLABORATION_PROTOCOL_VERSION}`);
  }
  const hello = check(HELLO_MESSAGE, value, "hello");
  if (!hello.ok) return refused(hello.problem);
  const name = hello.value.writer.name.trim();
  if (name === "") return refuse("invalid", "hello.writer.name: must not be empty");
  if ([...name].some((character) => isHiddenCharacter(character.codePointAt(0) ?? 0))) {
    return refuse(
      "invalid",
      "hello.writer.name: holds a control or direction-override character",
    );
  }
  return { ok: true, value: { ...hello.value, writer: { ...hello.value.writer, name } } };
}

/**
 * A presence message whose cursor message is as `chatTextOf` leaves it, or a refusal by name: a
 * message with a hidden character, a doubled space or an untrimmed end is not one a client of ours
 * sends, and what it hides would be shown to everyone.
 */
function readChat(message: ClientMessage): CollaborationParse<ClientMessage> {
  if (message.type === "presence" && message.chat !== undefined && !isShownChat(message.chat)) {
    return refuse(
      "invalid",
      "presence.chat: must be visible text, trimmed, with no hidden characters",
    );
  }
  return { ok: true, value: message };
}

/**
 * Reads an untrusted message from a client.
 */
export function parseClientMessage(value: unknown): CollaborationParse<ClientMessage> {
  const typed = check(TYPE_FIELD, value);
  if (!typed.ok) return refuse("invalid", "a message needs a text type");
  const type = typed.value.type;
  if (type === "hello") return readHello(value);
  const schema = MESSAGES.get(type);
  if (schema === undefined) {
    return refuse("invalid", `unknown message type ${JSON.stringify(type.slice(0, 40))}`);
  }
  const message = check(schema, value, type);
  if (!message.ok) return refused(message.problem);
  return readChat(message.value);
}

/**
 * Reads one edit, throwing a `ValidationError` that names the problem when it is not one.
 */
export function readBoardOperation(value: unknown): BoardOperation {
  return read(BOARD_OPERATION, value, "edit");
}

/**
 * Reads an edit group id: letters, digits and `-`, 1 to 64 characters. Throws a
 * `ValidationError` naming the problem when it is not one.
 */
export function editGroup(value: unknown): string {
  return read(EDIT_GROUP, value, "group");
}

/**
 * The request id of an untrusted message, or null when it has none that is valid.
 */
export function clientMessageId(value: unknown): number | null {
  const id = check(ID_FIELD, value);
  return id.ok ? id.value.id : null;
}

/**
 * Builds a refusal, cutting the message to the allowed length.
 */
export function refusal(
  id: number | null,
  code: RefusalCode,
  message: string,
  locks: readonly LockDetails[] = [],
  retryAfter: number | null = null,
): RefusedMessage {
  return {
    type: "refused",
    id,
    code,
    message: message.slice(0, MAX_REFUSAL_MESSAGE),
    locks,
    retryAfter,
  };
}

/**
 * True when a refusal is well formed: a known code, a message a person can read, and for
 * `locked` the holder and expiry of every lock in the way.
 */
export function isWellFormedRefusal(message: RefusedMessage, now: number): boolean {
  if (!REFUSAL_CODES.some((code) => code === message.code)) return false;
  if (typeof message.message !== "string" || message.message.trim() === "") return false;
  if (message.message.length > MAX_REFUSAL_MESSAGE) return false;
  if (message.code === "locked") {
    if (message.locks.length === 0) return false;
    for (const lock of message.locks) {
      if (!ITEM_ID_PATTERN.test(lock.block)) return false;
      if (!SESSION_ID_PATTERN.test(lock.holder.session) || lock.holder.name === "") return false;
      if (lock.expires !== null && !(lock.expires > now - 1)) return false;
    }
  }
  if (message.code === "rate_limited" && !(typeof message.retryAfter === "number")) return false;
  return true;
}
