/**
 * @module
 * Remembers the answers to one client's last requests, so a retried request is answered once
 * and never applied twice (docs/architecture/core.md, Resilient by design; #269). A client that
 * lost a reply (a window reloading in the middle of an edit, an agent whose connection dropped)
 * sends the same request with the same id again and is given the first answer, even while the
 * first is still running. An id sent again with other content is refused: ids are used once.
 *
 * ```mermaid
 * flowchart LR
 *   Request[Request id 7] --> Known{Id 7 remembered?}
 *   Known -->|no| Run[Run it, remember the answer]
 *   Known -->|same content| First[The first answer]
 *   Known -->|other content| Refused[Refused: ids are used once]
 * ```
 */
import { bytesToHex } from "@notorious/common";
import { ArgumentError } from "@notorious/validation/errors";
import type { KeptPool } from "./keptPool.ts";

export * from "./keptPool.ts";

/**
 * How many answers each client's memory keeps: the last 1,000 requests.
 */
export const REMEMBERED_ANSWERS = 1_000;

/**
 * What a request's content is reduced to before it is compared: content up to this many
 * characters is kept as it is, and longer content is kept as its SHA-256.
 */
const KEPT_AS_TEXT = 256;

/**
 * Why a request was not run: its id was used before for other content.
 */
export class ReusedRequestId extends ArgumentError {
  readonly id: number | string;

  constructor(id: number | string) {
    super({
      code: "request.id-reused",
      message: `request ${String(id).slice(0, 64)} was already used for another request`,
    });
    this.name = "ReusedRequestId";
    this.id = id;
  }
}

/**
 * One remembered request: what it asked, and its answer, settled or still running.
 */
interface Remembered<Answer> {
  readonly content: string;
  /**
   * The answer, settled or running; once it settles it is replaced by what `keep` makes of it.
   */
  answer: Promise<Answer>;
  /**
   * Gives back what the entry holds of the shared pool, once it is held there.
   */
  release?: () => void;
}

/**
 * The content of a request reduced for comparing: short content as it is, long content as its
 * SHA-256, so a thousand large requests are not kept whole.
 */
export async function requestContent(content: string): Promise<string> {
  if (content.length <= KEPT_AS_TEXT) return `text:${content}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return `sha256:${bytesToHex(new Uint8Array(digest))}:${content.length}`;
}

/**
 * The answers to one client's last REMEMBERED_ANSWERS requests, by request id.
 */
export class AnswerMemory<Answer> {
  readonly #limit: number;
  readonly #keep: ((answer: Answer) => Answer) | undefined;
  readonly #pool: KeptPool | undefined;
  /**
   * In the order the requests arrived, so the oldest is the first forgotten.
   */
  readonly #answers = new Map<number | string, Remembered<Answer>>();

  /**
   * A memory of at most `limit` answers. `keep`, when given, turns a settled answer into what is
   * remembered (a shorter one), so a large answer is not held a thousand times; the first caller is
   * still given the whole answer. `pool`, when given, is a budget shared with other memories: each
   * kept answer counts its size as JSON there, and the oldest answer of any memory is let go when
   * the pool is over its limit (security review F2b).
   */
  constructor(
    limit: number = REMEMBERED_ANSWERS,
    keep?: (answer: Answer) => Answer,
    pool?: KeptPool,
  ) {
    this.#keep = keep;
    this.#pool = pool;
    this.#limit = Number.isSafeInteger(limit) && limit > 0 ? limit : REMEMBERED_ANSWERS;
  }

  /**
   * Answers request `id` with `content` (the request written as text): the first answer when
   * the same request was seen before, or what `run` answers, remembered. Rejects with
   * ReusedRequestId when the id was used for other content. A request whose run throws is
   * forgotten, so sending it again runs it again.
   */
  async answer(id: number | string, content: string, run: () => Promise<Answer>): Promise<Answer> {
    const reduced = await requestContent(content);
    const known = this.#answers.get(id);
    if (known !== undefined) {
      if (known.content !== reduced) throw new ReusedRequestId(id);
      return await known.answer;
    }
    // Run it, remember it under its id, and forget the oldest past the limit.
    const answer = run();
    const remembered: Remembered<Answer> = { content: reduced, answer };
    this.#answers.set(id, remembered);
    while (this.#answers.size > this.#limit) {
      const oldest = this.#answers.entries().next();
      if (oldest.done === true) break;
      this.#drop(oldest.value[0], oldest.value[1]);
    }
    try {
      const settled = await answer;
      const kept = this.#keep === undefined ? settled : this.#keep(settled);
      if (this.#keep !== undefined) remembered.answer = Promise.resolve(kept);
      this.#hold(id, remembered, kept);
      return settled;
    } catch (error) {
      this.#drop(id, remembered);
      throw error;
    }
  }

  /**
   * How many answers are remembered now.
   */
  get size(): number {
    return this.#answers.size;
  }

  /**
   * Forgets request `id`, so sending it again runs it again. For an answer that applied nothing,
   * which a retry may safely redo.
   */
  forget(id: number | string): void {
    const remembered = this.#answers.get(id);
    if (remembered !== undefined) this.#drop(id, remembered);
  }

  /**
   * Counts a settled answer in the shared pool, when there is one.
   */
  #hold(id: number | string, remembered: Remembered<Answer>, kept: Answer): void {
    if (this.#pool === undefined || this.#answers.get(id) !== remembered) return;
    const size = (JSON.stringify(kept) ?? "").length + remembered.content.length;
    remembered.release = this.#pool.admit(size, () => {
      if (this.#answers.get(id) === remembered) this.#answers.delete(id);
    });
  }

  /**
   * Forgets one entry, if it is still the one held under `id`, and gives back its share of the pool.
   */
  #drop(id: number | string, remembered: Remembered<Answer>): void {
    if (this.#answers.get(id) !== remembered) return;
    this.#answers.delete(id);
    remembered.release?.();
  }

  /**
   * Whether request `id` is remembered.
   */
  has(id: number | string): boolean {
    return this.#answers.has(id);
  }
}
