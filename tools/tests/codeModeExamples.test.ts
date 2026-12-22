// The plugin packages' model parts join first, as the reference tool joins them (ADR-0368).
import "../../apps/desktop/plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { ApiCatalog, CheckerStripper, exampleOf } from "@notorious/mcp-code-mode";
import { shippedAgentCommands } from "../codeModeReference.ts";

/**
 * Every shipped command's usage example type-checks against the declarations it is shown in
 * (ADR-0413): one script holding every example, so a renamed field breaks this test, not an agent.
 */
Deno.test("code mode examples: every shipped example type-checks against the full declarations", async () => {
  const commands = shippedAgentCommands();
  const declarations = new ApiCatalog(commands).declarations();
  const lines = commands.map((command) => exampleOf(command));
  const source = `const boardId = "01JD3Z8Q4M5N6P7R8S9T0V1W2X";\n${lines.join("\n")}`;
  const stripper = new CheckerStripper();
  try {
    const answer = await stripper.strip(source, declarations);
    const failing = answer.ok || !("errors" in answer)
      ? []
      : (answer.errors ?? []).map((error) => `${commands[error.line - 2]?.name}: ${error.message}`);
    assertEquals(failing, []);
    assert(answer.ok);
  } finally {
    stripper.close();
  }
});
