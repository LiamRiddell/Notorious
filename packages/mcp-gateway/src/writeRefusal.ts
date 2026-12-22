/**
 * @module
 * A write the core refused, as the gateway tells the agent (#1677, ADR-0361). A vault command that
 * writes answers a refusal as a value, `{ ok: false, code, message }` (the shape of a write's
 * result), not as a thrown error: an unknown content type, an edit its type refuses, a vault that
 * is read only or was moved, a block kind that does not take the type. Reported as a done
 * call, the agent would believe its table was made and the write budget would be spent for it;
 * this reads the shape so the gateway reports a refusal, with its code, and charges nothing.
 */
import { REFUSAL_CODES, type RefusalCode } from "@notorious/protocol";
import { ownField } from "@notorious/validation";

/**
 * The most characters of the core's words the agent is shown.
 */
const MAX_MESSAGE = 500;

/**
 * The code and words of a refusal `value` stands for, or null when `value` is no refusal. A code
 * that is none of the protocol's is `invalid`, and a message that is not text is `refused`.
 */
export function writeRefusal(value: unknown): { code: RefusalCode; message: string } | null {
  if (ownField(value, "ok") !== false) return null;
  const code = ownField(value, "code");
  const message = ownField(value, "message");
  return {
    code: REFUSAL_CODES.find((known) => known === code) ?? "invalid",
    message: typeof message === "string" ? message.slice(0, MAX_MESSAGE) : "refused",
  };
}
