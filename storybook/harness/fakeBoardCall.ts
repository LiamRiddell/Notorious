/**
 * @module
 * The harness's stand-in for the core a board's notes reach (`BoardCall`, the Solve plugin's
 * calls): `solve.suggest` answered by the stand-in words (`fakeSuggestions.ts`, ADR-0161) and
 * `solve.tokens` by the stand-in parts (`fakeTokens.ts`, ADR-0162), each read through the Core
 * API's own schemas as the bridge reads the core's answers. `board.run` runs its commands on the
 * harness's board when it is given one. Any other method is refused, as the
 * core refuses a call it does not know.
 */
import { CORE_METHOD_TABLE, type CoreMethodName, type CoreMethodReply } from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import { BridgeError } from "../../packages/app/src/bridge.ts";
import type { BoardCall } from "../../packages/app/src/blocks/shared/notePart.ts";
import { fakeSuggestWords } from "./fakeSuggestions.ts";
import { fakeReadTokens } from "./fakeTokens.ts";

/**
 * The board the harness's notes are on, an id as the core's are.
 */
export const HARNESS_BOARD = "01J00000000000000000000000";

/**
 * The stand-in's answer to `method` with `params`, before it is read.
 */
function answerOf(
  method: CoreMethodName,
  params: Record<string, unknown>,
  textOf: (note: string) => string | undefined,
  run: ((call: { readonly command: string; readonly input: unknown }) => void) | undefined,
): Promise<unknown> {
  // A press on a card's checklist box runs its command on the harness's board (#1740).
  if (method === "board.run" && run !== undefined) {
    const read = check(CORE_METHOD_TABLE["board.run"].params, params, method);
    if (!read.ok) return Promise.reject(new BridgeError("board.run was asked badly"));
    for (const call of read.value.commands) run(call);
    return Promise.resolve({ ok: true, seq: null });
  }
  if (method === "solve.suggest") {
    const read = check(CORE_METHOD_TABLE["solve.suggest"].params, params, method);
    if (!read.ok) return Promise.reject(new BridgeError("solve.suggest was asked badly"));
    const { note, line, text, at } = read.value;
    return fakeSuggestWords(textOf)(note, line, text, at);
  }
  if (method === "solve.tokens") {
    const read = check(CORE_METHOD_TABLE["solve.tokens"].params, params, method);
    if (!read.ok) return Promise.reject(new BridgeError("solve.tokens was asked badly"));
    return fakeReadTokens()(read.value.note, read.value.lines);
  }
  return Promise.reject(new BridgeError(`the harness does not answer ${method}`));
}

/**
 * The stand-in for the harness's board, reading a note's text with `textOf`.
 */
export function fakeBoardCall(
  textOf: (note: string) => string | undefined,
  run?: (call: { readonly command: string; readonly input: unknown }) => void,
): BoardCall {
  return {
    board: HARNESS_BOARD,
    call: async <Name extends CoreMethodName>(
      method: Name,
      params: Record<string, unknown>,
    ): Promise<CoreMethodReply<Name>> => {
      const schema: Schema<CoreMethodReply<Name>> = CORE_METHOD_TABLE[method].reply;
      const read = check(schema, await answerOf(method, params, textOf, run), method);
      if (!read.ok) {
        throw new BridgeError(`the harness answered ${method} with something unreadable`);
      }
      return read.value;
    },
  };
}
