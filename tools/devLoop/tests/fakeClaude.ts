/**
 * @module
 * A stand-in for `claude -p --input-format stream-json`, run as a child process by the warm session
 * tests: it reads one JSON line from stdin for each turn and answers with an assistant line and a
 * `result` line that name its own process id, so a test can tell sessions apart and see one end. A turn
 * whose text contains DIE ends the process without a result; one containing HANG names its process and then prints nothing.
 */
import { ownField } from "@notorious/validation";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
let pending = "";
let turn = 0;

/**
 * The text of the user turn one input line holds, or an empty string.
 */
function turnText(line: string): string {
  try {
    const content = ownField(ownField(JSON.parse(line), "message"), "content");
    const first = Array.isArray(content) ? content[0] : undefined;
    const text = ownField(first, "text");
    return typeof text === "string" ? text : "";
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return "";
  }
}

for await (const chunk of Deno.stdin.readable) {
  pending += decoder.decode(chunk, { stream: true });
  const parts = pending.split("\n");
  pending = parts.pop() ?? "";
  for (const line of parts) {
    const text = turnText(line);
    turn++;
    if (text.includes("DIE")) Deno.exit(3);
    const words = `pid ${Deno.pid} turn ${turn}`;
    const assistant = { type: "assistant", message: { content: [{ type: "text", text: words }] } };
    await Deno.stdout.write(encoder.encode(`${JSON.stringify(assistant)}\n`));
    // A turn that says HANG has named its process and says nothing more: it never answers.
    if (text.includes("HANG")) continue;
    const result = { type: "result", subtype: "success", is_error: false, result: words };
    await Deno.stdout.write(encoder.encode(`${JSON.stringify(result)}\n`));
  }
}
