/**
 * @module
 * A write's reply as the page reads it, and the input a vote command takes for a step: the
 * shapes the core's write calls answer and send (appCore.ts).
 */
import type { ServerMessage, VoteStep, WriteResultView } from "@notorious/protocol";

/**
 * What a vote command takes for a step: the fields the step names, and nothing else.
 */
export function voteInput(step: VoteStep): Record<string, unknown> {
  if (step.action === "start") {
    return {
      ...(step.dots === undefined ? {} : { dots: step.dots }),
      ...(step.scope === undefined ? {} : { scope: step.scope }),
      ...(step.kinds === undefined ? {} : { kinds: step.kinds }),
    };
  }
  if (step.action === "place" || step.action === "take") return { id: step.block ?? "" };
  return {};
}

/**
 * A write's reply as the page reads it.
 */
export function writeResult(reply: ServerMessage): WriteResultView {
  // A write that changed the board, or a refused one, carries the person's undo and redo depth.
  const history = (reply.type === "done" || reply.type === "refused") &&
      reply.history !== undefined
    ? { history: reply.history }
    : {};
  if (reply.type === "done") {
    const created = reply.created === undefined || reply.created.length === 0
      ? {}
      : { created: reply.created };
    // An undo or redo names the blocks it changed, whose later changes it kept (#196) and what it
    // undid or redid (#1738).
    const touched = reply.touched === undefined ? {} : { touched: reply.touched };
    const kept = reply.kept === undefined ? {} : { kept: reply.kept };
    // A replace says how much it changed and which items it left alone (#1252).
    const replaced = reply.replaced === undefined ? {} : { replaced: reply.replaced };
    const skipped = reply.skipped === undefined ? {} : { skipped: reply.skipped };
    return {
      ok: true,
      seq: reply.seq,
      ...history,
      ...created,
      ...touched,
      ...kept,
      ...(reply.label === undefined ? {} : { label: reply.label }),
      ...replaced,
      ...skipped,
    };
  }
  if (reply.type === "refused") {
    return { ok: false, code: reply.code, message: reply.message, ...history };
  }
  return { ok: false, code: "invalid", message: `unexpected ${reply.type}` };
}
